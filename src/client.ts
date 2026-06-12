import { EndpointPool } from "./endpointPool.js";
import { StaticFeeEstimator } from "./fee.js";
import type {
  ConfirmedTransactionResult,
  ConfirmationCommitment,
  ConfirmationPolicy,
  EndpointSnapshot,
  FeeEstimate,
  ResilientRpcClientOptions,
  RetryPolicy,
  RpcRequestBody,
  RpcResponseBody,
  TransactionStatus
} from "./types.js";

const DEFAULT_RETRY: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 50,
  maxDelayMs: 500
};

const DEFAULT_CONFIRMATION: ConfirmationPolicy = {
  commitment: "confirmed",
  maxPolls: 12,
  pollDelayMs: 500
};

export class ResilientRpcClient {
  private readonly pool: EndpointPool;
  private readonly fetchImpl: NonNullable<ResilientRpcClientOptions["fetch"]>;
  private readonly retry: RetryPolicy;
  private readonly confirmation: ConfirmationPolicy;
  private readonly metrics: ResilientRpcClientOptions["metrics"];
  private readonly relay: ResilientRpcClientOptions["relay"];
  private readonly feeEstimator: NonNullable<ResilientRpcClientOptions["feeEstimator"]>;

  constructor(options: ResilientRpcClientOptions) {
    const defaultTimeoutMs = options.defaultTimeoutMs ?? 2500;
    this.pool = new EndpointPool(options.endpoints, defaultTimeoutMs);
    this.fetchImpl = options.fetch ?? fetch;
    this.retry = { ...DEFAULT_RETRY, ...options.retry };
    this.confirmation = { ...DEFAULT_CONFIRMATION, ...options.confirmation };
    this.metrics = options.metrics;
    this.relay = options.relay;
    this.feeEstimator = options.feeEstimator ?? new StaticFeeEstimator(1000);
  }

  async rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt < this.retry.maxAttempts; attempt += 1) {
      const endpoint = this.pool.acquire();
      const started = Date.now();
      try {
        const response = await this.fetchWithTimeout(
          endpoint.url,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...endpoint.headers
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: `${Date.now()}-${attempt}`,
              method,
              params
            } satisfies RpcRequestBody)
          },
          endpoint.timeoutMs
        );
        const latencyMs = Date.now() - started;

        if (response.status === 429) {
          this.pool.recordFailure(endpoint.url, "rate limited", true);
          this.metrics?.recordRequest({
            endpoint: endpoint.url,
            method,
            status: "rate_limited",
            latencyMs
          });
          throw new Error("RPC endpoint rate limited");
        }
        if (!response.ok) {
          this.pool.recordFailure(endpoint.url, `HTTP ${response.status}`);
          this.metrics?.recordRequest({
            endpoint: endpoint.url,
            method,
            status: "error",
            latencyMs
          });
          throw new Error(`RPC endpoint failed: HTTP ${response.status}`);
        }

        const payload = (await response.json()) as RpcResponseBody<T>;
        if (payload.error) {
          this.pool.recordFailure(endpoint.url, payload.error.message);
          this.metrics?.recordRequest({
            endpoint: endpoint.url,
            method,
            status: "error",
            latencyMs
          });
          throw new Error(payload.error.message);
        }

        this.pool.recordSuccess(endpoint.url, latencyMs);
        this.metrics?.recordRequest({
          endpoint: endpoint.url,
          method,
          status: "success",
          latencyMs
        });
        return payload.result as T;
      } catch (error) {
        lastError = error;
        if (error instanceof Error && error.name === "AbortError") {
          const latencyMs = Date.now() - started;
          this.pool.recordFailure(endpoint.url, "timeout");
          this.metrics?.recordRequest({
            endpoint: endpoint.url,
            method,
            status: "timeout",
            latencyMs
          });
        }
        await sleep(backoff(attempt, this.retry));
      } finally {
        endpoint.release();
      }
    }

    throw lastError instanceof Error ? lastError : new Error("RPC request failed");
  }

  async sendRawTransaction(rawTransaction: Uint8Array): Promise<string> {
    const started = Date.now();
    if (this.relay) {
      try {
        const result = await this.relay.sendRawTransaction(rawTransaction);
        this.metrics?.recordTransaction({
          route: "relay",
          status: "success",
          latencyMs: Date.now() - started
        });
        return result.signature;
      } catch {
        this.metrics?.recordTransaction({
          route: "relay",
          status: "fallback",
          latencyMs: Date.now() - started
        });
      }
    }

    const signature = await this.rpc<string>("sendTransaction", [
      Buffer.from(rawTransaction).toString("base64"),
      { encoding: "base64", maxRetries: 0 }
    ]);
    this.metrics?.recordTransaction({
      route: "rpc",
      status: "success",
      latencyMs: Date.now() - started
    });
    return signature;
  }

  async sendAndConfirmRawTransaction(
    rawTransaction: Uint8Array,
    options: Partial<ConfirmationPolicy> = {}
  ): Promise<ConfirmedTransactionResult> {
    const policy = { ...this.confirmation, ...options };
    const signature = await this.sendRawTransaction(rawTransaction);
    const status = await this.confirmTransaction(signature, policy);

    return {
      signature,
      status: stripPolls(status),
      polls: status.polls,
      confirmed: isAtLeastCommitment(status.confirmationStatus, policy.commitment)
    };
  }

  async estimateFee(): Promise<FeeEstimate> {
    return this.feeEstimator.estimateFee();
  }

  async getTransactionStatus(signature: string): Promise<TransactionStatus> {
    const response = await this.rpc<{
      value: Array<{
        confirmationStatus?: "processed" | "confirmed" | "finalized";
        slot?: number;
        confirmations?: number | null;
        err?: unknown;
      } | null>;
    }>("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);

    const status = response.value[0];
    if (!status) {
      return { signature, status: "missing" };
    }

    const transactionStatus: TransactionStatus = {
      signature,
      status: "found"
    };

    if (status.confirmationStatus) {
      transactionStatus.confirmationStatus = status.confirmationStatus;
    }
    if (status.slot !== undefined) {
      transactionStatus.slot = status.slot;
    }
    if (status.confirmations !== undefined) {
      transactionStatus.confirmations = status.confirmations;
    }
    if (status.err !== undefined) {
      transactionStatus.err = status.err;
    }

    return transactionStatus;
  }

  async confirmTransaction(
    signature: string,
    options: Partial<ConfirmationPolicy> = {}
  ): Promise<TransactionStatus & { polls: number }> {
    const policy = { ...this.confirmation, ...options };
    let latest: TransactionStatus = { signature, status: "missing" };

    for (let poll = 1; poll <= policy.maxPolls; poll += 1) {
      latest = await this.getTransactionStatus(signature);
      if (latest.err) {
        throw new Error(`Transaction ${signature} failed: ${JSON.stringify(latest.err)}`);
      }
      if (isAtLeastCommitment(latest.confirmationStatus, policy.commitment)) {
        return { ...latest, polls: poll };
      }
      if (poll < policy.maxPolls) {
        await sleep(policy.pollDelayMs);
      }
    }

    throw new Error(
      `Transaction ${signature} did not reach ${policy.commitment} after ${policy.maxPolls} polls; latest status: ${latest.confirmationStatus ?? latest.status}`
    );
  }

  snapshots(): EndpointSnapshot[] {
    return this.pool.snapshots();
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }
}

function backoff(attempt: number, retry: RetryPolicy): number {
  return Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** attempt);
}

function isAtLeastCommitment(
  actual: ConfirmationCommitment | undefined,
  target: ConfirmationCommitment
): boolean {
  if (!actual) return false;
  const order: Record<ConfirmationCommitment, number> = {
    processed: 0,
    confirmed: 1,
    finalized: 2
  };
  return order[actual] >= order[target];
}

function stripPolls(status: TransactionStatus & { polls: number }): TransactionStatus {
  const { polls: _polls, ...transactionStatus } = status;
  return transactionStatus;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
