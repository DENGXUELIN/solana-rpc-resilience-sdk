import type {
  ResilientRpcClient,
} from "./client.js";
import type { SerializableTransaction, WalletLike } from "./types.js";

type CompatibleSendTransactionOptions = {
  skipPreflight?: boolean;
  preflightCommitment?: string;
  maxRetries?: number;
  minContextSlot?: number;
};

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

export function createSolanaWalletAdapterBridge<
  TTransaction extends SerializableTransaction,
  TWallet extends WalletLike & {
    signTransaction: (transaction: TTransaction) => Promise<TTransaction>;
  }
>(
  wallet: TWallet,
  rpc: ResilientRpcClient
): TWallet & {
  sendTransaction(
    transaction: TTransaction,
    connection?: unknown,
    options?: CompatibleSendTransactionOptions
  ): Promise<string>;
} {
  return {
    ...wallet,
    async sendTransaction(
      transaction: TTransaction,
      _connection?: unknown,
      _options?: CompatibleSendTransactionOptions
    ): Promise<string> {
      const signed = await wallet.signTransaction(transaction);
      return rpc.sendRawTransaction(signed.serialize());
    }
  };
}
