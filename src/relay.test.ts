import { describe, expect, it, vi } from "vitest";
import { createJitoRelayStrategy } from "./relay.js";
import type { FetchLike } from "./types.js";

describe("createJitoRelayStrategy", () => {
  it("sends a base64 transaction payload to a Jito-style relay", async () => {
    const fetchImpl: FetchLike = vi.fn(async () =>
      new Response(JSON.stringify({ result: "sig" }), { status: 200 })
    );
    const relay = createJitoRelayStrategy({
      relayUrl: "https://jito.example",
      fetch: fetchImpl
    });

    await expect(relay.sendRawTransaction(new Uint8Array([1, 2, 3]))).resolves.toEqual({
      signature: "sig",
      relayName: "jito"
    });

    const [, init] = vi.mocked(fetchImpl).mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual(
      expect.objectContaining({
        method: "sendTransaction",
        params: ["AQID", { encoding: "base64" }]
      })
    );
  });

  it("raises relay JSON errors", async () => {
    const relay = createJitoRelayStrategy({
      relayUrl: "https://jito.example",
      fetch: async () =>
        new Response(JSON.stringify({ error: { message: "bundle rejected" } }), {
          status: 200
        })
    });

    await expect(relay.sendRawTransaction(new Uint8Array([1]))).rejects.toThrow(
      "bundle rejected"
    );
  });
});
