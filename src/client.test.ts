import { describe, expect, it, vi } from "vitest";
import { ResilientRpcClient } from "./client.js";
import { JsonFeeEstimator, StaticFeeEstimator } from "./fee.js";
import { createOpenTelemetryMetricsSink, InMemoryMetricsSink } from "./metrics.js";
import { createJitoRelayStrategy } from "./relay.js";
import { createSimulatedFetch } from "./simulation.js";
import {
  createResilientWalletAdapter,
  createSolanaWalletAdapterBridge
} from "./walletAdapter.js";
import type { FetchLike } from "./types.js";

describe("ResilientRpcClient", () => {
  it("fails over when the primary endpoint returns an error", async () => {
    const metrics = new InMemoryMetricsSink();
    const fetchImpl = createSimulatedFetch({
      "https://slow.example": { failFirst: 5 },
      "https://fast.example": { result: "healthy-result" }
    });
    const client = new ResilientRpcClient({
      endpoints: [
        { url: "https://slow.example" },
        { url: "https://fast.example" }
      ],
      fetch: fetchImpl,
      metrics,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.rpc("getLatestBlockhash")).resolves.toBe("healthy-result");

    expect(metrics.requests.map((entry) => entry.status)).toEqual(["error", "success"]);
    expect(client.snapshots()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "https://slow.example",
          failures: 1
        }),
        expect.objectContaining({
          url: "https://fast.example",
          successes: 1
        })
      ])
    );
  });

  it("records rate limits and avoids a saturated endpoint", async () => {
    const metrics = new InMemoryMetricsSink();
    const fetchImpl = createSimulatedFetch({
      "https://limited.example": { rateLimitFirst: 1 },
      "https://backup.example": { result: "backup" }
    });
    const client = new ResilientRpcClient({
      endpoints: [
        { url: "https://limited.example" },
        { url: "https://backup.example" }
      ],
      fetch: fetchImpl,
      metrics,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.rpc("getHealth")).resolves.toBe("backup");

    expect(metrics.requests[0]).toEqual(
      expect.objectContaining({ status: "rate_limited" })
    );
    expect(client.snapshots()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "https://limited.example",
          rateLimited: 1
        })
      ])
    );
  });

  it("uses a relay first and returns the relay signature", async () => {
    const metrics = new InMemoryMetricsSink();
    const relayFetch: FetchLike = vi.fn(async () =>
      new Response(JSON.stringify({ result: "relay-signature" }), { status: 200 })
    );
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": { result: "rpc-signature" }
      }),
      relay: createJitoRelayStrategy({
        relayUrl: "https://jito.example",
        fetch: relayFetch
      }),
      metrics
    });

    await expect(client.sendRawTransaction(new Uint8Array([1, 2, 3]))).resolves.toBe(
      "relay-signature"
    );

    expect(relayFetch).toHaveBeenCalledOnce();
    expect(metrics.transactions).toEqual([
      expect.objectContaining({ route: "relay", status: "success" })
    ]);
  });

  it("falls back to RPC when the relay is unavailable", async () => {
    const metrics = new InMemoryMetricsSink();
    const relayFetch: FetchLike = vi.fn(async () => new Response("nope", { status: 503 }));
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": { result: "rpc-signature" }
      }),
      relay: createJitoRelayStrategy({
        relayUrl: "https://jito.example",
        fetch: relayFetch
      }),
      metrics,
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.sendRawTransaction(new Uint8Array([4, 5, 6]))).resolves.toBe(
      "rpc-signature"
    );

    expect(metrics.transactions.map((entry) => entry.status)).toEqual([
      "fallback",
      "success"
    ]);
  });

  it("supports static and JSON-backed fee estimators", async () => {
    const staticEstimator = new StaticFeeEstimator(1234);
    await expect(staticEstimator.estimateFee()).resolves.toEqual(
      expect.objectContaining({
        microLamportsPerComputeUnit: 1234,
        source: "static"
      })
    );

    const fetchImpl: FetchLike = vi.fn(async () =>
      new Response(JSON.stringify({ priorityFee: 4321 }), { status: 200 })
    );
    const jsonEstimator = new JsonFeeEstimator(
      "https://fees.example",
      (payload) => Number((payload as { priorityFee: number }).priorityFee),
      fetchImpl
    );

    await expect(jsonEstimator.estimateFee()).resolves.toEqual(
      expect.objectContaining({
        microLamportsPerComputeUnit: 4321,
        source: "https://fees.example"
      })
    );
  });

  it("surfaces JSON-RPC error responses", async () => {
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32000, message: "blockhash not found" }
          }),
          { status: 200 }
        ),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.rpc("sendTransaction")).rejects.toThrow("blockhash not found");
    expect(client.snapshots()[0]).toEqual(
      expect.objectContaining({ failures: 1, lastError: "blockhash not found" })
    );
  });

  it("reports transaction status through the resilient RPC path", async () => {
    const signature = "5JstatusSignature";
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": {
          result: {
            value: [
              {
                confirmationStatus: "confirmed",
                confirmations: 1,
                err: null,
                slot: 123
              }
            ]
          }
        }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.getTransactionStatus(signature)).resolves.toEqual({
      signature,
      status: "found",
      confirmationStatus: "confirmed",
      confirmations: 1,
      err: null,
      slot: 123
    });
  });

  it("reports missing transaction status", async () => {
    const signature = "5JmissingSignature";
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": {
          result: {
            value: [null]
          }
        }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.getTransactionStatus(signature)).resolves.toEqual({
      signature,
      status: "missing"
    });
  });

  it("reports sparse transaction status without undefined optional fields", async () => {
    const signature = "5JsparseSignature";
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": {
          result: {
            value: [
              {
                confirmations: null
              }
            ]
          }
        }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.getTransactionStatus(signature)).resolves.toEqual({
      signature,
      status: "found",
      confirmations: null
    });
  });

  it("sends and confirms a transaction after polling status", async () => {
    const signature = "5JconfirmedSignature";
    let statusPolls = 0;
    const fetchImpl: FetchLike = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string };
      if (body.method === "sendTransaction") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: signature }));
      }

      statusPolls += 1;
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: statusPolls,
          result: {
            value: [
              statusPolls === 1
                ? null
                : {
                    confirmationStatus: statusPolls === 2 ? "processed" : "confirmed",
                    confirmations: statusPolls === 2 ? 2 : 1,
                    err: null,
                    slot: 9000 + statusPolls
                  }
            ]
          }
        })
      );
    });
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: fetchImpl,
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
      confirmation: { maxPolls: 4, pollDelayMs: 1 }
    });

    await expect(
      client.sendAndConfirmRawTransaction(new Uint8Array([13, 14, 15]))
    ).resolves.toEqual({
      signature,
      confirmed: true,
      polls: 3,
      status: {
        signature,
        status: "found",
        confirmationStatus: "confirmed",
        confirmations: 1,
        err: null,
        slot: 9003
      }
    });
  });

  it("times out when a transaction never reaches the target commitment", async () => {
    const signature = "5JslowSignature";
    const fetchImpl: FetchLike = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string };
      if (body.method === "sendTransaction") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: signature }));
      }

      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: {
            value: [
              {
                confirmationStatus: "processed",
                confirmations: 2,
                err: null,
                slot: 50
              }
            ]
          }
        })
      );
    });
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: fetchImpl,
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
      confirmation: { maxPolls: 2, pollDelayMs: 1 }
    });

    await expect(
      client.sendAndConfirmRawTransaction(new Uint8Array([16, 17, 18]), {
        commitment: "confirmed"
      })
    ).rejects.toThrow("did not reach confirmed after 2 polls");
  });

  it("fails fast when transaction status contains an on-chain error", async () => {
    const signature = "5JfailedSignature";
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": {
          result: {
            value: [
              {
                confirmationStatus: "confirmed",
                err: { InstructionError: [0, "Custom"] },
                slot: 222
              }
            ]
          }
        }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
      confirmation: { maxPolls: 1, pollDelayMs: 1 }
    });

    await expect(client.confirmTransaction(signature)).rejects.toThrow(
      "Transaction 5JfailedSignature failed"
    );
  });

  it("records request timeouts", async () => {
    const metrics = new InMemoryMetricsSink();
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example", timeoutMs: 1 }],
      fetch: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
      metrics,
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    await expect(client.rpc("getVersion")).rejects.toThrow("aborted");
    expect(metrics.requests[0]).toEqual(
      expect.objectContaining({ status: "timeout" })
    );
  });

  it("raises JSON fee estimator HTTP failures", async () => {
    const estimator = new JsonFeeEstimator(
      "https://fees.example",
      () => 1,
      async () => new Response("bad", { status: 500 })
    );

    await expect(estimator.estimateFee()).rejects.toThrow("HTTP 500");
  });

  it("creates an OpenTelemetry metrics sink", () => {
    const sink = createOpenTelemetryMetricsSink("test-meter");

    expect(() => {
      sink.recordRequest({
        endpoint: "https://rpc.example",
        method: "getHealth",
        status: "success",
        latencyMs: 12
      });
      sink.recordTransaction({
        route: "rpc",
        status: "success",
        latencyMs: 13
      });
    }).not.toThrow();
  });

  it("wraps a wallet adapter without changing its existing fields", async () => {
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": { result: "wallet-signature" }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });
    const signTransaction = vi.fn(async (transaction: unknown) => transaction);
    const wallet = createResilientWalletAdapter(
      {
        publicKey: "wallet-public-key",
        signTransaction: signTransaction as <T>(transaction: T) => Promise<T>
      },
      client
    );

    await expect(wallet.sendTransaction(new FakeTransaction([7, 8, 9]))).resolves.toBe(
      "wallet-signature"
    );
    expect(wallet.publicKey).toBe("wallet-public-key");
    expect(signTransaction).toHaveBeenCalledOnce();
  });

  it("bridges a Solana wallet-adapter-style signer", async () => {
    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": { result: "adapter-signature" }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });
    const signTransaction = vi.fn(async (transaction: FakeTransaction) => transaction);
    const wallet = createSolanaWalletAdapterBridge(
      {
        publicKey: null,
        signTransaction
      },
      client
    );

    await expect(
      wallet.sendTransaction(new FakeTransaction([10, 11, 12]), undefined, {
        skipPreflight: true
      })
    ).resolves.toBe("adapter-signature");
    expect(signTransaction).toHaveBeenCalledOnce();
  });
});

class FakeTransaction {
  constructor(private readonly bytes: number[]) {}

  serialize(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}
