import { describe, expect, it } from "vitest";
import {
  address,
  createSolanaRpcFromTransport,
  isJsonRpcPayload,
  type RpcTransport
} from "@solana/web3.js";
import { ResilientRpcClient } from "./client.js";
import { createSimulatedFetch } from "./simulation.js";

describe("web3.js v2 compatibility", () => {
  it("coexists with @solana/web3.js v2 packages and transport-style RPC calls", async () => {
    const owner = address("11111111111111111111111111111111");
    const seenMethods: string[] = [];
    const transport: RpcTransport = async ({ payload }) => {
      expect(isJsonRpcPayload(payload)).toBe(true);
      if (!isJsonRpcPayload(payload)) {
        throw new Error("Expected JSON-RPC payload");
      }
      seenMethods.push(payload.method);
      return {
        jsonrpc: "2.0",
        id: "id" in payload ? payload.id : 1,
        result: {
          context: { slot: 1n },
          value: {
            data: ["", "base64"],
            executable: false,
            lamports: 1n,
            owner,
            rentEpoch: 1n,
            space: 0n
          }
        }
      };
    };

    const web3Rpc = createSolanaRpcFromTransport(transport);
    const web3Account = await web3Rpc
      .getAccountInfo(owner, { encoding: "base64" })
      .send();

    const client = new ResilientRpcClient({
      endpoints: [{ url: "https://rpc.example" }],
      fetch: createSimulatedFetch({
        "https://rpc.example": {
          result: {
            value: {
              owner
            }
          }
        }
      }),
      retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 }
    });

    const account = await client.rpc<{ value: { owner: string } }>("getAccountInfo", [
      owner.toString(),
      { encoding: "base64" }
    ]);

    expect(web3Account.value?.owner).toBe(owner);
    expect(account.value.owner).toBe(owner);
    expect(seenMethods).toEqual(["getAccountInfo"]);
  });
});
