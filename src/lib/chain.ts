import { AddressLookupTableAccount, Connection, PublicKey, type Commitment, type VersionedTransaction, type VersionedTransactionResponse } from "@solana/web3.js";
import { AccountLayout, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";

export interface WalletToken {
  mint: string;
  /** Base units, summed over all of the wallet's accounts for this mint. */
  amount: bigint;
  decimals: number;
}

/** Wrapped SOL mint. Native SOL is reported under this mint too (Jupiter wraps it). */
export const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";
import { getConfig } from "./config";

/** The few chain reads the transaction builder needs. Mocked in unit tests. */
export interface ChainReader {
  getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** Lamports held by each address (0 if the account does not exist). */
  getLamports(addresses: PublicKey[]): Promise<number[]>;
  /** SPL token amount of each token account, or null if the account does not exist. */
  getTokenAmounts(tokenAccounts: PublicKey[]): Promise<(bigint | null)[]>;
  /** Priority fee in micro-lamports per CU for a transaction touching these accounts. */
  getPriorityFee(accounts: PublicKey[]): Promise<number>;
  /** All non-empty SPL / Token-2022 balances of a wallet (not native SOL). */
  getWalletTokens(owner: PublicKey): Promise<WalletToken[]>;
  getLookupTables(addresses: string[]): Promise<AddressLookupTableAccount[]>;
  /** Simulate (no signature, never sent) and return the token amounts of these accounts afterwards. */
  simulateTokenAmounts(tx: VersionedTransaction, tokenAccounts: PublicKey[]): Promise<{ ok: boolean; amounts: (bigint | null)[] }>;
}

const COMMITMENT: Commitment = "confirmed";
let connection: Connection | undefined;

export function getConnection(): Connection {
  connection ??= new Connection(getConfig().SOLANA_RPC_URL, COMMITMENT);
  return connection;
}

export function createChainReader(conn: Connection = getConnection()): ChainReader {
  return {
    getLatestBlockhash: () => conn.getLatestBlockhash(COMMITMENT),

    async getLamports(addresses) {
      const infos = await conn.getMultipleAccountsInfo(addresses, COMMITMENT);
      return infos.map((i) => i?.lamports ?? 0);
    },

    async getTokenAmounts(tokenAccounts) {
      const infos = await conn.getMultipleAccountsInfo(tokenAccounts, COMMITMENT);
      return infos.map((i) => (i && i.data.length >= AccountLayout.span ? AccountLayout.decode(i.data).amount : null));
    },

    async getPriorityFee(accounts) {
      const { PRIORITY_FEE_MICROLAMPORTS: fallback, MAX_PRIORITY_FEE_MICROLAMPORTS: max } = getConfig();
      let fee = fallback;
      try {
        // Helius-specific method. Any other RPC rejects it and we use the configured fallback.
        const res = await fetch(conn.rpcEndpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: "memepay",
            method: "getPriorityFeeEstimate",
            params: [{ accountKeys: accounts.map((a) => a.toBase58()), options: { priorityLevel: "Medium" } }],
          }),
          signal: AbortSignal.timeout(3000),
        });
        const json = (await res.json()) as { result?: { priorityFeeEstimate?: number } };
        const estimate = json.result?.priorityFeeEstimate;
        if (typeof estimate === "number" && Number.isFinite(estimate)) fee = Math.ceil(estimate);
      } catch {
        /* use fallback */
      }
      return Math.min(Math.max(fee, 1), max);
    },

    async getWalletTokens(owner) {
      const results = await Promise.all(
        [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
          conn.getParsedTokenAccountsByOwner(owner, { programId }, COMMITMENT),
        ),
      );
      const byMint = new Map<string, WalletToken>();
      for (const { value } of results) {
        for (const { account } of value) {
          const info = (account.data as { parsed?: { info?: Record<string, any> } }).parsed?.info;
          if (!info || info.state === "frozen") continue;
          const mint = String(info.mint);
          const amount = BigInt(info.tokenAmount?.amount ?? "0");
          if (amount === 0n) continue;
          const prev = byMint.get(mint);
          byMint.set(mint, { mint, amount: (prev?.amount ?? 0n) + amount, decimals: Number(info.tokenAmount.decimals) });
        }
      }
      return [...byMint.values()];
    },

    async simulateTokenAmounts(tx, tokenAccounts) {
      const { value } = await conn.simulateTransaction(tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: COMMITMENT,
        accounts: { encoding: "base64", addresses: tokenAccounts.map((a) => a.toBase58()) },
      });
      const amounts = (value.accounts ?? tokenAccounts.map(() => null)).map((a) => {
        const data = a ? Buffer.from(a.data[0], "base64") : null;
        return data && data.length >= AccountLayout.span ? AccountLayout.decode(data).amount : null;
      });
      return { ok: value.err === null, amounts };
    },

    async getLookupTables(addresses) {
      if (addresses.length === 0) return [];
      const keys = addresses.map((a) => new PublicKey(a));
      const infos = await conn.getMultipleAccountsInfo(keys, COMMITMENT);
      return infos.flatMap((info, i) =>
        info ? [new AddressLookupTableAccount({ key: keys[i], state: AddressLookupTableAccount.deserialize(info.data) })] : [],
      );
    },
  };
}

/**
 * Successful signatures that mention `reference`, oldest first.
 * (@solana/pay's findReference returns only the oldest one, even if it failed,
 * which would hide a later successful retry.)
 */
export async function findReferenceSignatures(reference: PublicKey, conn: Connection = getConnection()) {
  const sigs = await conn.getSignaturesForAddress(reference, { limit: 25 }, "confirmed");
  return sigs.filter((s) => s.err === null).map((s) => s.signature).reverse();
}

export async function getTransaction(
  signature: string,
  conn: Connection = getConnection(),
): Promise<VersionedTransactionResponse | null> {
  return conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
}
