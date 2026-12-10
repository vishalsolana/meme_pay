import { PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";

export interface ExpectedPayment {
  merchant: PublicKey;
  usdcMint: PublicKey;
  /** Minimum USDC (base units) the merchant must have received. */
  amount: bigint;
  reference: PublicKey;
}

export type VerifyResult =
  | { ok: true; payer: string; received: bigint }
  | { ok: false; reason: string };

/**
 * Check a confirmed transaction against what we expected, using the chain's own
 * before/after token balances. This does not trust anything the client told us.
 * Works for plain transfers and for swap transactions alike.
 */
export function verifyPaymentTransaction(tx: VersionedTransactionResponse | null, expected: ExpectedPayment): VerifyResult {
  if (!tx) return { ok: false, reason: "transaction not found" };
  const meta = tx.meta;
  if (!meta) return { ok: false, reason: "transaction has no status metadata" };
  if (meta.err) return { ok: false, reason: "transaction failed on-chain" };

  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses ?? undefined });
  const all: PublicKey[] = [...keys.staticAccountKeys, ...(keys.accountKeysFromLookups?.writable ?? []), ...(keys.accountKeysFromLookups?.readonly ?? [])];
  if (!all.some((k) => k.equals(expected.reference))) return { ok: false, reason: "reference key not in transaction" };

  const mint = expected.usdcMint.toBase58();
  const merchant = expected.merchant.toBase58();
  const sumFor = (balances: typeof meta.postTokenBalances) =>
    new Map((balances ?? []).filter((b) => b.mint === mint && b.owner === merchant).map((b) => [b.accountIndex, BigInt(b.uiTokenAmount.amount)]));

  const pre = sumFor(meta.preTokenBalances);
  const post = sumFor(meta.postTokenBalances);
  let received = 0n;
  for (const [index, after] of post) received += after - (pre.get(index) ?? 0n);

  if (received < expected.amount) {
    return { ok: false, reason: `merchant received ${received} USDC base units, expected at least ${expected.amount}` };
  }
  return { ok: true, payer: keys.staticAccountKeys[0].toBase58(), received };
}
