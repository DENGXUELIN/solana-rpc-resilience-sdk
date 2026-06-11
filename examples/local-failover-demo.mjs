import {
  InMemoryMetricsSink,
  ResilientRpcClient,
  createJitoRelayStrategy,
  createSimulatedFetch
} from "../dist/index.js";

const metrics = new InMemoryMetricsSink();

const rpcFetch = createSimulatedFetch({
  "https://primary-rpc.example": {
    failFirst: 1,
    result: "primary-recovers"
  },
  "https://backup-rpc.example": {
    result: "backup-answers"
  }
});

let relayAttempts = 0;
const relay = createJitoRelayStrategy({
  relayUrl: "https://jito-relay.example",
  fetch: async () => {
    relayAttempts += 1;
    return new Response(
      relayAttempts === 1
        ? "temporarily unavailable"
        : JSON.stringify({ result: "relay-signature" }),
      { status: relayAttempts === 1 ? 503 : 200 }
    );
  }
});

const client = new ResilientRpcClient({
  endpoints: [
    { url: "https://primary-rpc.example" },
    { url: "https://backup-rpc.example" }
  ],
  fetch: rpcFetch,
  relay,
  metrics,
  retry: {
    maxAttempts: 2,
    baseDelayMs: 1,
    maxDelayMs: 1
  }
});

const health = await client.rpc("getHealth");
const signature = await client.sendRawTransaction(new Uint8Array([1, 2, 3]));

console.log(
  JSON.stringify(
    {
      health,
      signature,
      endpoints: client.snapshots(),
      metrics
    },
    null,
    2
  )
);
