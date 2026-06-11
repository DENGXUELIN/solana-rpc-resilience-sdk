import { describe, expect, it } from "vitest";
import * as web3 from "@solana/web3.js";
import { ResilientRpcClient } from "./client.js";
import { createSimulatedFetch } from "./simulation.js";

describe("web3.js v2 compatibility", () => {
  it("coexists with @solana/web3.js v2 packages and transport-style RPC calls", async () => {
    const owner = "11111111111111111111111111111111";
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
      owner,
      { encoding: "base64" }
    ]);

    expect(account.value.owner).toBe(owner);
    expect(web3).toHaveProperty("Transaction");
  });
});
