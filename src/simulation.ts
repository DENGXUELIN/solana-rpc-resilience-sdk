import type { FetchLike } from "./types.js";

type SimulatedEndpoint = {
  latencyMs?: number;
  failFirst?: number;
  rateLimitFirst?: number;
  result?: unknown;
};

export function createSimulatedFetch(
  endpoints: Record<string, SimulatedEndpoint>
): FetchLike {
  const counters = new Map<string, number>();

  return async (input: string | URL): Promise<Response> => {
    const url = input.toString();
    const config = endpoints[url];
    if (!config) return jsonResponse({ error: { message: "unknown endpoint" } }, 404);

    const count = (counters.get(url) ?? 0) + 1;
    counters.set(url, count);

    if (config.latencyMs) await sleep(config.latencyMs);
    if (config.rateLimitFirst && count <= config.rateLimitFirst) {
      return jsonResponse({ error: { message: "rate limited" } }, 429);
    }
    if (config.failFirst && count <= config.failFirst) {
      return jsonResponse({ error: { message: "simulated failure" } }, 500);
    }

    return jsonResponse({
      jsonrpc: "2.0",
      id: count,
      result: config.result ?? `ok-${url}`
    });
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
