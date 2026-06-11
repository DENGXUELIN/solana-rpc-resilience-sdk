import type {
  ResilientRpcClient,
} from "./client.js";
import type { SerializableTransaction, WalletLike } from "./types.js";

export function createResilientWalletAdapter<TWallet extends WalletLike>(
  wallet: TWallet,
  rpc: ResilientRpcClient
): TWallet & {
  sendTransaction(transaction: SerializableTransaction): Promise<string>;
} {
  return {
    ...wallet,
    async sendTransaction(transaction: SerializableTransaction): Promise<string> {
      const signed = wallet.signTransaction
        ? await wallet.signTransaction(transaction)
        : transaction;
      return rpc.sendRawTransaction(signed.serialize());
    }
  };
}
