import type { FetchLike, RelaySendResult, RelayStrategy } from "./types.js";

export function createJitoRelayStrategy(options: {
  relayUrl: string;
  fetch?: FetchLike;
  encode?: (transaction: Uint8Array) => string;
}): RelayStrategy {
  const fetchImpl = options.fetch ?? fetch;
  const encode = options.encode ?? ((transaction) => Buffer.from(transaction).toString("base64"));

  return {
    name: "jito",
    async sendRawTransaction(rawTransaction: Uint8Array): Promise<RelaySendResult> {
      const response = await fetchImpl(options.relayUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "jito-send",
          method: "sendTransaction",
          params: [encode(rawTransaction), { encoding: "base64" }]
        })
      });

      if (!response.ok) {
        throw new Error(`Jito relay failed: HTTP ${response.status}`);
      }

      const payload = (await response.json()) as {
        result?: string;
        error?: { message?: string };
      };
      if (!payload.result) {
        throw new Error(payload.error?.message ?? "Jito relay returned no signature");
      }

      return {
        signature: payload.result,
        relayName: "jito"
      };
    }
  };
}
