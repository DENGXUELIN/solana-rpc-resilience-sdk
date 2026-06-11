#!/usr/bin/env node
import { ResilientRpcClient } from "../client.js";

const args = parseArgs(process.argv.slice(2));
const endpoints = args.endpoint;

if (endpoints.length === 0) {
  console.error(
    "Usage: solana-rpc-doctor --endpoint <url> [--endpoint <url>] [--signature <tx>] [--json]"
  );
  process.exit(2);
}

const client = new ResilientRpcClient({
  endpoints: endpoints.map((url) => ({ url })),
  defaultTimeoutMs: args.timeoutMs
});

try {
  const version = await client.rpc("getVersion");
  const fee = await client.estimateFee();
  const transactionStatus = args.signature
    ? await client.getTransactionStatus(args.signature)
    : undefined;
  const report = {
    ok: true,
    version,
    fee,
    transactionStatus,
    endpoints: client.snapshots()
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("Solana RPC doctor: OK");
    if (transactionStatus) {
      console.log(
        `Transaction ${transactionStatus.signature}: ${transactionStatus.status}${
          transactionStatus.confirmationStatus
            ? ` (${transactionStatus.confirmationStatus})`
            : ""
        }`
      );
    }
    console.table(report.endpoints);
  }
} catch (error) {
  const report = {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    endpoints: client.snapshots()
  };
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.error(report.error);
  process.exit(1);
}

function parseArgs(argv: string[]): {
  endpoint: string[];
  json: boolean;
  signature?: string;
  timeoutMs: number;
} {
  const endpoint: string[] = [];
  let json = false;
  let signature: string | undefined;
  let timeoutMs = 2500;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--endpoint") {
      const value = argv[index + 1];
      if (!value) throw new Error("--endpoint requires a value");
      endpoint.push(value);
      index += 1;
    } else if (arg === "--signature") {
      const value = argv[index + 1];
      if (!value) throw new Error("--signature requires a value");
      signature = value;
      index += 1;
    } else if (arg === "--timeout-ms") {
      const value = argv[index + 1];
      if (!value) throw new Error("--timeout-ms requires a value");
      timeoutMs = Number(value);
      index += 1;
    }
  }

  return signature
    ? { endpoint, json, signature, timeoutMs }
    : { endpoint, json, timeoutMs };
}
