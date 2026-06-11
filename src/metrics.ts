import { metrics } from "@opentelemetry/api";
import type { RpcMetricsSink } from "./types.js";

export class InMemoryMetricsSink implements RpcMetricsSink {
  readonly requests: Array<{
    endpoint: string;
    method: string;
    status: "success" | "error" | "timeout" | "rate_limited";
    latencyMs: number;
  }> = [];

  readonly transactions: Array<{
    route: "relay" | "rpc";
    status: "success" | "fallback" | "error";
    latencyMs: number;
  }> = [];

  recordRequest(input: {
    endpoint: string;
    method: string;
    status: "success" | "error" | "timeout" | "rate_limited";
    latencyMs: number;
  }): void {
    this.requests.push(input);
  }

  recordTransaction(input: {
    route: "relay" | "rpc";
    status: "success" | "fallback" | "error";
    latencyMs: number;
  }): void {
    this.transactions.push(input);
  }
}

export function createOpenTelemetryMetricsSink(
  meterName = "solana-rpc-resilience-sdk"
): RpcMetricsSink {
  const meter = metrics.getMeter(meterName);
  const rpcLatency = meter.createHistogram("solana.rpc.latency_ms", {
    description: "RPC request latency in milliseconds"
  });
  const rpcRequests = meter.createCounter("solana.rpc.requests", {
    description: "RPC requests by endpoint, method, and status"
  });
  const transactionLatency = meter.createHistogram("solana.transaction.latency_ms", {
    description: "Transaction submission latency in milliseconds"
  });
  const transactions = meter.createCounter("solana.transaction.submissions", {
    description: "Transaction submissions by route and status"
  });

  return {
    recordRequest(input) {
      rpcLatency.record(input.latencyMs, {
        endpoint: input.endpoint,
        method: input.method,
        status: input.status
      });
      rpcRequests.add(1, {
        endpoint: input.endpoint,
        method: input.method,
        status: input.status
      });
    },
    recordTransaction(input) {
      transactionLatency.record(input.latencyMs, {
        route: input.route,
        status: input.status
      });
      transactions.add(1, {
        route: input.route,
        status: input.status
      });
    }
  };
}
