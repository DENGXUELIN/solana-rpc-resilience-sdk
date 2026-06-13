# Solana RPC Resilience SDK

Submission package for the Superteam Earn bounty: **Build SDK that improves RPC and transaction reliability for Solana dApps**.

The SDK focuses on the bounty's required surface:

- web3.js v2-compatible transport interfaces
- RPC health scoring, failover, retry, timeout, and rate-limit avoidance
- MEV/Jito relay-first transaction submission with RPC fallback
- dynamic fee estimation through pluggable providers
- send-and-confirm flow with configurable commitment polling
- wallet-adapter integration
- OpenTelemetry-compatible metric hooks
- diagnostics CLI
- network failure and latency simulation tests

## Bounty Requirement Map

| Requirement | Implementation |
|---|---|
| Public GitHub repo with source code | Public repository: `https://github.com/DENGXUELIN/solana-rpc-resilience-sdk`. |
| `web3.js v2.0` compatibility verified with tests | `src/web3v2Compatibility.test.ts` imports `@solana/web3.js@2.0.0` and verifies transport-style RPC calls with v2 address helpers. |
| Wallet adapter integration | `createResilientWalletAdapter()` wraps generic wallets; `createSolanaWalletAdapterBridge()` supports the wallet-adapter signer shape without adding the old adapter dependency chain. |
| Jito/MEV routing | `createJitoRelayStrategy()` sends base64 transactions to a Jito-style relay first and falls back to RPC on relay failure. |
| Transaction confirmation | `sendAndConfirmRawTransaction()` submits through the resilient relay/RPC path, polls `getSignatureStatuses`, fails fast on on-chain errors, and supports configurable `processed`/`confirmed`/`finalized` targets. |
| Observability | `createOpenTelemetryMetricsSink()` records RPC request and transaction submission counters/histograms. |
| Diagnostics CLI | `solana-rpc-doctor` checks RPC health, fee estimates, and optional transaction status, and can emit JSON. |
| 90%+ test coverage | `npm run coverage` enforces global thresholds and uses network simulation tests. |

## Install

```bash
npm install
```

## Verify

```bash
npm run build
npm test
npm run coverage
npm run chaos
```

Latest local verification:

```text
npm run build   # passed
npm test        # 5 files, 24 tests passed
npm run coverage
npm run chaos   # offline deterministic failover benchmark passed
```

## Example

```ts
import {
  ResilientRpcClient,
  createResilientWalletAdapter,
  createSolanaWalletAdapterBridge,
  createJitoRelayStrategy
} from "@dengxuelin/solana-rpc-resilience-sdk";

const rpc = new ResilientRpcClient({
  endpoints: [
    { url: "https://api.mainnet-beta.solana.com" },
    { url: "https://rpc.ankr.com/solana" }
  ],
  relay: createJitoRelayStrategy({
    relayUrl: "https://mainnet.block-engine.jito.wtf/api/v1/transactions"
  })
});

const wallet = createResilientWalletAdapter(existingWallet, rpc);
await wallet.sendTransaction(transaction);

const solanaWallet = createSolanaWalletAdapterBridge(existingSolanaWalletAdapter, rpc);
await solanaWallet.sendTransaction(transaction, undefined, { skipPreflight: true });

const result = await rpc.sendAndConfirmRawTransaction(transaction.serialize(), {
  commitment: "confirmed",
  maxPolls: 20,
  pollDelayMs: 500
});
console.log(result.signature, result.confirmed, result.status.confirmationStatus);
```

## Local Failure Simulation Demo

```bash
npm run demo
```

The demo uses simulated endpoints. It forces the primary RPC to fail first, routes the request to a backup, makes the first relay submission fail, and then shows the RPC fallback signature plus endpoint metrics.

## Offline Chaos Benchmark

```bash
npm run chaos
```

The benchmark is deterministic and does not call Solana mainnet, devnet, public RPCs, or any relay. It simulates a primary RPC HTTP 500, backup RPC HTTP 429, archive RPC recovery, relay-first failure with RPC fallback, a second relay success, and confirmation polling to `confirmed`. The script self-checks those invariants and exits non-zero if failover, rate-limit handling, relay fallback, or confirmation behavior regress.

## Diagnostics CLI

```bash
npm run build
node dist/cli/doctor.js --endpoint https://api.devnet.solana.com --json
node dist/cli/doctor.js --endpoint https://api.devnet.solana.com --signature <tx-signature> --json
```

## Design Notes

The SDK keeps Solana transport integration explicit rather than hiding it behind a single global connection. This matters because production dApps often need different behavior for read RPC, send RPC, relay submission, and observability.

Endpoint scoring considers:

- success and failure counts
- rate-limit responses
- p50 and p95 latency
- inflight request caps
- configured endpoint weights

Transaction submission uses:

1. relay-first send for MEV-aware routing
2. recorded fallback metric if the relay fails
3. RPC `sendTransaction` fallback with base64 serialization

Transaction diagnostics use `getSignatureStatuses` through the same resilient endpoint pool, so the CLI can report whether a submitted signature is missing, processed, confirmed, or finalized while still benefiting from failover and request metrics.

For submit flows, `sendAndConfirmRawTransaction()` combines relay-first/RPC-fallback submission with status polling. It treats on-chain transaction errors as hard failures, times out when the requested commitment is not reached, and returns the final status plus poll count for logging and SLO dashboards.

The package pins `@solana/web3.js@2.0.0` to match the bounty wording. npm warns that `@solana/web3.js@2` has moved to `@solana/kit`, so the SDK's public API is transport-oriented and can be adapted to Kit without changing the resilience layer. The wallet bridge uses the same signer shape as Solana wallet adapters without pulling the legacy adapter package into runtime dependencies.

`npm audit` currently reports 0 vulnerabilities with the exact `@solana/web3.js@2.0.0` dependency. The SDK avoids adding the older wallet-adapter dependency chain, keeps all RPC traffic injectable, and documents the migration path to Kit.
