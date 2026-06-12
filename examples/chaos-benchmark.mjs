import {
  InMemoryMetricsSink,
  ResilientRpcClient,
  createJitoRelayStrategy
} from "../dist/index.js";

const metrics = new InMemoryMetricsSink();
const endpointCalls = new Map();
const statusPolls = new Map();

const rpcFetch = async (input, init) => {
  const url = String(input);
  const request = JSON.parse(String(init?.body ?? "{}"));
  const callNumber = increment(endpointCalls, url);

  await delay(url.includes("archive") ? 2 : 1);

  if (url.includes("primary") && callNumber === 1) {
    return rpcError(request.id, "primary warmup failure", 500);
  }
  if (url.includes("backup") && callNumber === 1) {
    return rpcError(request.id, "backup rate limited", 429);
  }

  if (request.method === "sendTransaction") {
    return rpcResult(request.id, `rpc-fallback-signature-${callNumber}`);
  }

  if (request.method === "getSignatureStatuses") {
    const signature = request.params?.[0]?.[0] ?? "unknown-signature";
    const poll = increment(statusPolls, signature);
    return rpcResult(request.id, {
      value: [
        poll === 1
          ? null
          : {
              confirmationStatus: poll === 2 ? "confirmed" : "finalized",
              slot: 424242 + poll,
              confirmations: poll === 2 ? 1 : null,
              err: null
            }
      ]
    });
  }

  return rpcResult(request.id, {
    endpoint: url,
    method: request.method,
    syntheticSlot: 9000 + callNumber
  });
};

let relayAttempts = 0;
const relay = createJitoRelayStrategy({
  relayUrl: "https://jito-relay.example",
  fetch: async () => {
    relayAttempts += 1;
    await delay(1);
    if (relayAttempts === 1) {
      return new Response("relay temporarily unavailable", { status: 503 });
    }
    return rpcResult("jito-send", `relay-signature-${relayAttempts}`);
  }
});

const client = new ResilientRpcClient({
  endpoints: [
    { url: "https://primary-rpc.example", timeoutMs: 100 },
    { url: "https://backup-rpc.example", timeoutMs: 100 },
    { url: "https://archive-rpc.example", timeoutMs: 100 }
  ],
  fetch: rpcFetch,
  relay,
  metrics,
  retry: {
    maxAttempts: 3,
    baseDelayMs: 1,
    maxDelayMs: 1
  },
  confirmation: {
    commitment: "confirmed",
    maxPolls: 4,
    pollDelayMs: 1
  }
});

const started = Date.now();
const readResults = [];
for (let index = 0; index < 20; index += 1) {
  readResults.push(
    await client.rpc("getLatestBlockhash", [{ benchmark: "chaos", index }])
  );
}

const confirmation = await client.sendAndConfirmRawTransaction(new Uint8Array([1, 2, 3]));
const relaySuccessSignature = await client.sendRawTransaction(new Uint8Array([4, 5, 6]));
const durationMs = Date.now() - started;

const requestStats = countBy(metrics.requests, "status");
const transactionStats = countBy(metrics.transactions, "status");
const routeStats = countBy(metrics.transactions, "route");
const endpoints = client.snapshots();
const operations = readResults.length + 2;

const summary = {
  scenario: "offline deterministic RPC chaos benchmark",
  operations,
  successfulOperations: operations,
  successRate: 1,
  durationMs,
  absorbedRpcFailures: (requestStats.error ?? 0) + (requestStats.rate_limited ?? 0),
  confirmation,
  relaySuccessSignature,
  requestStats,
  transactionStats,
  routeStats,
  endpoints,
  endpointCalls: Object.fromEntries(endpointCalls),
  notes: [
    "primary RPC fails once with HTTP 500",
    "backup RPC rate-limits once with HTTP 429",
    "archive RPC absorbs read, send, and confirmation traffic",
    "first relay send falls back to RPC; second relay send succeeds",
    "confirmation polling reaches confirmed commitment"
  ]
};

assertBenchmark(summary);
console.log(JSON.stringify(summary, null, 2));

function assertBenchmark(summary) {
  const archive = summary.endpoints.find((endpoint) =>
    endpoint.url.includes("archive")
  );
  const primary = summary.endpoints.find((endpoint) =>
    endpoint.url.includes("primary")
  );
  const backup = summary.endpoints.find((endpoint) =>
    endpoint.url.includes("backup")
  );

  const checks = [
    [summary.successRate === 1, "all high-level operations must succeed"],
    [summary.absorbedRpcFailures >= 2, "benchmark must absorb RPC failures"],
    [summary.requestStats.error >= 1, "primary HTTP 500 path must be recorded"],
    [summary.requestStats.rate_limited >= 1, "429 rate-limit path must be recorded"],
    [summary.transactionStats.fallback >= 1, "relay fallback metric must be recorded"],
    [summary.transactionStats.success >= 2, "RPC and relay transaction successes must be recorded"],
    [summary.routeStats.relay >= 2, "relay route must be attempted twice"],
    [summary.routeStats.rpc >= 1, "RPC transaction fallback must be used"],
    [summary.confirmation.confirmed, "transaction must reach requested commitment"],
    [summary.confirmation.polls === 2, "confirmation should complete on the second poll"],
    [primary?.failures === 1, "primary endpoint should record one failure"],
    [backup?.rateLimited === 1, "backup endpoint should record one rate limit"],
    [(archive?.successes ?? 0) >= 20, "archive endpoint should carry the recovered traffic"]
  ];

  const failures = checks
    .filter(([passed]) => !passed)
    .map(([, message]) => message);
  if (failures.length > 0) {
    throw new Error(`Chaos benchmark failed:\n- ${failures.join("\n- ")}`);
  }
}

function rpcResult(id, result) {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      result
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function rpcError(id, message, status) {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message
      }
    }),
    { status, headers: { "content-type": "application/json" } }
  );
}

function countBy(items, key) {
  return items.reduce((counts, item) => {
    counts[item[key]] = (counts[item[key]] ?? 0) + 1;
    return counts;
  }, {});
}

function increment(map, key) {
  const value = (map.get(key) ?? 0) + 1;
  map.set(key, value);
  return value;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
