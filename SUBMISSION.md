# Superteam Submission Packet

Listing: `Build SDK that improves RPC and transaction reliability for Solana dApps`

Repository:
https://github.com/DENGXUELIN/solana-rpc-resilience-sdk

I built a TypeScript Solana RPC resilience SDK focused on production dApp transaction reliability.

## What Is Included

- web3.js v2-compatible transport-style RPC client and compatibility test using `@solana/web3.js@2`.
- Weighted endpoint pool with health scoring, latency tracking, inflight caps, retry, timeout, failover, and 429/rate-limit handling.
- Relay-first transaction submission through a Jito-style `sendTransaction` relay, with automatic RPC fallback.
- Send-and-confirm flow that polls signature status to the requested commitment, fails fast on on-chain errors, and reports final status plus poll count.
- Pluggable dynamic fee estimators.
- OpenTelemetry-compatible metrics sink for RPC latency/failure and transaction route telemetry.
- Generic wallet wrapper plus wallet-adapter-compatible signer bridge exposing resilient `sendTransaction` while preserving the existing wallet shape.
- Diagnostics CLI: `solana-rpc-doctor` for RPC health, fee estimates, and optional transaction status lookup.
- Local network simulation helpers covering endpoint failure, latency, and rate limiting.
- Offline chaos benchmark that self-checks RPC 500 recovery, RPC 429 handling, relay fallback, relay success, and confirmation polling without touching public Solana infrastructure.
- GitHub Actions CI for build, tests, and coverage.

## Verification Commands

```bash
npm ci
npm run build
npm test
npm run coverage
npm run chaos
npm run lint
npm audit --json
```

## Latest Verification

Refreshed on 2026-06-13:

- `npm.cmd run build` passed.
- `npm.cmd test` passed: 5 test files, 24 tests.
- `npm.cmd run coverage` passed: statements 96.58%, branches 87.61%, functions 96.07%, lines 97.87%.
- `npm.cmd run chaos` passed: 22/22 operations, success rate 1.0, primary RPC 500 absorbed, backup RPC 429 handled, archive RPC recovery, relay fallback, second relay success, and confirmed polling in 2 polls.
- `npm.cmd run lint` passed.
- `npm.cmd audit --json` passed with 0 vulnerabilities.

## Compatibility Notes

The bounty asks for `web3.js v2`. npm currently warns that `@solana/web3.js@2` has moved to `@solana/kit`, so the SDK keeps a transport-oriented interface and includes a v2 compatibility test rather than depending on unstable high-level wallet APIs.

The package is pinned to `@solana/web3.js@2.0.0`, and `npm audit` reports 0 vulnerabilities. No additional legacy wallet-adapter dependency is used.
