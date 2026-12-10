import { describe, expect, it } from "vitest";
import { TransactionMessage, VersionedTransaction, type VersionedTransactionResponse, type TokenBalance } from "@solana/web3.js";
import { verifyPaymentTransaction } from "@/lib/verify";
import { buildUsdcPaymentTx } from "@/lib/tx/buildUsdcPayment";
import { USDC, ata, mockChain, newKey } from "./helpers";

const bal = (accountIndex: number, owner: string, amount: bigint, mint = USDC.toBase58()): TokenBalance => ({
  accountIndex,
  mint,
  owner,
  uiTokenAmount: { amount: amount.toString(), decimals: 6, uiAmount: null },
});

async function confirmedTx(opts: {
  amount?: bigint;
  received?: bigint;
  err?: unknown;
  mint?: string;
  creditTo?: "merchant" | "someone-else";
  includeReference?: boolean;
}) {
  const payer = newKey();
  const merchant = newKey();
  const reference = newKey();
  const amount = opts.amount ?? 1_000_000n;
  const chain = mockChain({
    tokens: new Map([
      [ata(payer).toBase58(), 10_000_000n],
      [ata(merchant).toBase58(), 0n],
    ]),
    lamports: new Map([[payer.toBase58(), 1e9]]),
  });
  let { transaction } = await buildUsdcPaymentTx({ payer, merchant, reference, usdcMint: USDC, amount, chain });

  if (opts.includeReference === false) {
    const msg = TransactionMessage.decompile(transaction.message);
    msg.instructions.at(-1)!.keys.pop();
    transaction = new VersionedTransaction(msg.compileToV0Message());
  }

  const keys = transaction.message.staticAccountKeys.map((k) => k.toBase58());
  const merchantAtaIdx = keys.indexOf(ata(merchant).toBase58());
  const payerAtaIdx = keys.indexOf(ata(payer).toBase58());
  const owner = opts.creditTo === "someone-else" ? newKey().toBase58() : merchant.toBase58();
  const received = opts.received ?? amount;

  const response = {
    slot: 1,
    blockTime: 0,
    transaction: { message: transaction.message, signatures: ["sig"] },
    meta: {
      err: opts.err ?? null,
      fee: 5000,
      preBalances: [],
      postBalances: [],
      loadedAddresses: { writable: [], readonly: [] },
      preTokenBalances: [bal(payerAtaIdx, payer.toBase58(), 10_000_000n), bal(merchantAtaIdx, owner, 0n, opts.mint)],
      postTokenBalances: [bal(payerAtaIdx, payer.toBase58(), 10_000_000n - received), bal(merchantAtaIdx, owner, received, opts.mint)],
    },
  } as unknown as VersionedTransactionResponse;

  return { response, expected: { merchant, usdcMint: USDC, amount, reference }, payer };
}

describe("verifyPaymentTransaction", () => {
  it("accepts a successful transfer of the exact amount and reports the payer", async () => {
    const { response, expected, payer } = await confirmedTx({});
    expect(verifyPaymentTransaction(response, expected)).toEqual({ ok: true, payer: payer.toBase58(), received: 1_000_000n });
  });

  it("accepts overpayment", async () => {
    const { response, expected } = await confirmedTx({ received: 1_500_000n });
    expect(verifyPaymentTransaction(response, expected).ok).toBe(true);
  });

  it("rejects underpayment", async () => {
    const { response, expected } = await confirmedTx({ received: 999_999n });
    expect(verifyPaymentTransaction(response, expected)).toMatchObject({ ok: false });
  });

  it("rejects a failed transaction", async () => {
    const { response, expected } = await confirmedTx({ err: { InstructionError: [2, "Custom"] } });
    expect(verifyPaymentTransaction(response, expected)).toMatchObject({ ok: false, reason: "transaction failed on-chain" });
  });

  it("rejects payment to a different wallet", async () => {
    const { response, expected } = await confirmedTx({ creditTo: "someone-else" });
    expect(verifyPaymentTransaction(response, expected).ok).toBe(false);
  });

  it("rejects a different token (e.g. a fake 'USDC' mint)", async () => {
    const { response, expected } = await confirmedTx({ mint: newKey().toBase58() });
    expect(verifyPaymentTransaction(response, expected).ok).toBe(false);
  });

  it("rejects a transaction without our reference", async () => {
    const { response, expected } = await confirmedTx({ includeReference: false });
    expect(verifyPaymentTransaction(response, expected)).toMatchObject({ ok: false, reason: "reference key not in transaction" });
  });

  it("rejects a missing transaction", () => {
    expect(verifyPaymentTransaction(null, { merchant: newKey(), usdcMint: USDC, amount: 1n, reference: newKey() }).ok).toBe(false);
  });
});
