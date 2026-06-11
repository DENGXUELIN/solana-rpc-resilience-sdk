import { describe, expect, it } from "vitest";
import { EndpointPool } from "./endpointPool.js";

describe("EndpointPool", () => {
  it("prefers the endpoint with the better score", () => {
    const pool = new EndpointPool(
      [
        { url: "https://a.example", weight: 1 },
        { url: "https://b.example", weight: 2 }
      ],
      2500
    );

    expect(pool.acquire().url).toBe("https://b.example");
  });

  it("penalizes failures and high latency in snapshots", () => {
    const pool = new EndpointPool(
      [
        { url: "https://a.example" },
        { url: "https://b.example" }
      ],
      2500
    );

    pool.recordSuccess("https://a.example", 100);
    pool.recordFailure("https://b.example", "boom");
    pool.recordFailure("https://b.example", "limited", true);

    const [a, b] = pool.snapshots().sort((left, right) =>
      left.url.localeCompare(right.url)
    );

    expect(a).toEqual(
      expect.objectContaining({
        url: "https://a.example",
        healthy: true,
        p50LatencyMs: 100
      })
    );
    expect(b).toEqual(
      expect.objectContaining({
        url: "https://b.example",
        failures: 2,
        rateLimited: 1,
        lastError: "limited"
      })
    );
    expect(a!.score).toBeGreaterThan(b!.score);
  });
});
