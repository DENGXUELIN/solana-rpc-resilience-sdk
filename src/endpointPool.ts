import type {
  EndpointSnapshot,
  RpcEndpointConfig
} from "./types.js";

type EndpointState = {
  config: Required<Pick<RpcEndpointConfig, "weight" | "timeoutMs" | "maxInflight">> &
    Omit<RpcEndpointConfig, "weight" | "timeoutMs" | "maxInflight">;
  inflight: number;
  successes: number;
  failures: number;
  rateLimited: number;
  latencies: number[];
  lastError: string | undefined;
};

const LATENCY_WINDOW = 50;

export class EndpointPool {
  private readonly endpoints: EndpointState[];

  constructor(endpoints: RpcEndpointConfig[], defaultTimeoutMs: number) {
    if (endpoints.length === 0) {
      throw new Error("At least one RPC endpoint is required");
    }

    this.endpoints = endpoints.map((endpoint) => ({
      config: {
        ...endpoint,
        weight: endpoint.weight ?? 1,
        timeoutMs: endpoint.timeoutMs ?? defaultTimeoutMs,
        maxInflight: endpoint.maxInflight ?? 8
      },
      inflight: 0,
      successes: 0,
      failures: 0,
      rateLimited: 0,
      latencies: [],
      lastError: undefined
    }));
  }

  acquire(): { url: string; headers: Record<string, string> | undefined; timeoutMs: number; release: () => void } {
    const endpoint = this.rank()[0];
    if (!endpoint) {
      throw new Error("No RPC endpoint available");
    }

    endpoint.inflight += 1;
    return {
      url: endpoint.config.url,
      headers: endpoint.config.headers,
      timeoutMs: endpoint.config.timeoutMs,
      release: () => {
        endpoint.inflight = Math.max(0, endpoint.inflight - 1);
      }
    };
  }

  recordSuccess(url: string, latencyMs: number): void {
    const endpoint = this.require(url);
    endpoint.successes += 1;
    endpoint.lastError = undefined;
    endpoint.latencies.push(latencyMs);
    if (endpoint.latencies.length > LATENCY_WINDOW) {
      endpoint.latencies.splice(0, endpoint.latencies.length - LATENCY_WINDOW);
    }
  }

  recordFailure(url: string, error: string, rateLimited = false): void {
    const endpoint = this.require(url);
    endpoint.failures += 1;
    endpoint.lastError = error;
    if (rateLimited) endpoint.rateLimited += 1;
  }

  snapshots(): EndpointSnapshot[] {
    return this.endpoints.map((endpoint) => {
      const snapshot: EndpointSnapshot = {
        url: endpoint.config.url,
        healthy: this.score(endpoint) > 0,
        inflight: endpoint.inflight,
        successes: endpoint.successes,
        failures: endpoint.failures,
        rateLimited: endpoint.rateLimited,
        p50LatencyMs: percentile(endpoint.latencies, 50),
        p95LatencyMs: percentile(endpoint.latencies, 95),
        score: this.score(endpoint)
      };
      if (endpoint.lastError !== undefined) {
        snapshot.lastError = endpoint.lastError;
      }
      return snapshot;
    });
  }

  private rank(): EndpointState[] {
    return [...this.endpoints].sort((a, b) => this.score(b) - this.score(a));
  }

  private score(endpoint: EndpointState): number {
    if (endpoint.inflight >= endpoint.config.maxInflight) return -1;

    const total = endpoint.successes + endpoint.failures + endpoint.rateLimited;
    const failureRate = total === 0 ? 0 : (endpoint.failures + endpoint.rateLimited * 2) / total;
    const p95 = percentile(endpoint.latencies, 95) ?? 200;
    const latencyPenalty = Math.min(1, p95 / 3000);
    const inflightPenalty = endpoint.inflight / endpoint.config.maxInflight;

    return (
      endpoint.config.weight * 100 -
      failureRate * 80 -
      latencyPenalty * 15 -
      inflightPenalty * 10
    );
  }

  private require(url: string): EndpointState {
    const endpoint = this.endpoints.find((item) => item.config.url === url);
    if (!endpoint) throw new Error(`Unknown endpoint: ${url}`);
    return endpoint;
  }
}

function percentile(values: number[], target: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((target / 100) * sorted.length) - 1
  );
  return sorted[index] ?? null;
}
