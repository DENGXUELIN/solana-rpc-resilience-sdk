import type { FeeEstimate, FeeEstimator, FetchLike } from "./types.js";

export class StaticFeeEstimator implements FeeEstimator {
  constructor(private readonly microLamportsPerComputeUnit: number) {}

  async estimateFee(): Promise<FeeEstimate> {
    return {
      microLamportsPerComputeUnit: this.microLamportsPerComputeUnit,
      source: "static",
      fetchedAt: new Date()
    };
  }
}

export class JsonFeeEstimator implements FeeEstimator {
  constructor(
    private readonly url: string,
    private readonly parse: (payload: unknown) => number,
    private readonly fetchImpl: FetchLike = fetch
  ) {}

  async estimateFee(): Promise<FeeEstimate> {
    const response = await this.fetchImpl(this.url);
    if (!response.ok) {
      throw new Error(`Fee estimator failed: HTTP ${response.status}`);
    }

    const payload: unknown = await response.json();
    return {
      microLamportsPerComputeUnit: this.parse(payload),
      source: this.url,
      fetchedAt: new Date()
    };
  }
}
