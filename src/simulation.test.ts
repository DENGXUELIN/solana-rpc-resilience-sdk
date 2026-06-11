import { describe, expect, it } from "vitest";
import { createSimulatedFetch } from "./simulation.js";

describe("createSimulatedFetch", () => {
  it("simulates latency, failures, and eventual success", async () => {
    const fetchImpl = createSimulatedFetch({
      "https://rpc.example": {
        latencyMs: 1,
        failFirst: 1,
        result: "ok"
      }
    });

    const first = await fetchImpl("https://rpc.example");
    const second = await fetchImpl("https://rpc.example");

    expect(first.status).toBe(500);
    await expect(second.json()).resolves.toEqual(
      expect.objectContaining({ result: "ok" })
    );
  });

  it("returns 404 for unknown endpoints", async () => {
    const fetchImpl = createSimulatedFetch({});
    await expect(fetchImpl("https://missing.example")).resolves.toEqual(
      expect.objectContaining({ status: 404 })
    );
  });
});
