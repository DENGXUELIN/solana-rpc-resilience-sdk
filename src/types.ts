export type RpcRequestBody = {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: unknown[];
};

export type RpcResponseBody<T = unknown> = {
  jsonrpc: "2.0";
  id: string | number;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type RpcEndpointConfig = {
  url: string;
  weight?: number;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxInflight?: number;
};

export type EndpointSnapshot = {
  url: string;
  healthy: boolean;
  inflight: number;
  successes: number;
  failures: number;
  rateLimited: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  score: number;
  lastError?: string;
};

export type FeeEstimate = {
  microLamportsPerComputeUnit: number;
  source: string;
  fetchedAt: Date;
};

export type FeeEstimator = {
  estimateFee(): Promise<FeeEstimate>;
};

export type RelaySendResult = {
  signature: string;
  relayName: string;
};

export type TransactionStatus = {
  signature: string;
  status: "found" | "missing";
  confirmationStatus?: "processed" | "confirmed" | "finalized";
  slot?: number;
  confirmations?: number | null;
  err?: unknown;
};

export type ConfirmationCommitment = "processed" | "confirmed" | "finalized";

export type ConfirmedTransactionResult = {
  signature: string;
  status: TransactionStatus;
  polls: number;
  confirmed: boolean;
};

export type RelayStrategy = {
  name: string;
  sendRawTransaction(rawTransaction: Uint8Array): Promise<RelaySendResult>;
};

export type RpcMetricsSink = {
  recordRequest(input: {
    endpoint: string;
    method: string;
    status: "success" | "error" | "timeout" | "rate_limited";
    latencyMs: number;
  }): void;
  recordTransaction(input: {
    route: "relay" | "rpc";
    status: "success" | "fallback" | "error";
    latencyMs: number;
  }): void;
};

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export type RetryPolicy = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
};

export type ConfirmationPolicy = {
  commitment: ConfirmationCommitment;
  maxPolls: number;
  pollDelayMs: number;
};

export type ResilientRpcClientOptions = {
  endpoints: RpcEndpointConfig[];
  fetch?: FetchLike;
  metrics?: RpcMetricsSink;
  relay?: RelayStrategy;
  feeEstimator?: FeeEstimator;
  retry?: Partial<RetryPolicy>;
  confirmation?: Partial<ConfirmationPolicy>;
  defaultTimeoutMs?: number;
};

export type WalletLike = {
  publicKey?: unknown;
  signTransaction?: <T>(transaction: T) => Promise<T>;
  signAllTransactions?: <T>(transactions: T[]) => Promise<T[]>;
};

export type SerializableTransaction = {
  serialize(): Uint8Array;
};
