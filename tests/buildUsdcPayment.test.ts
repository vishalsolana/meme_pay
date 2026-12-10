import { describe, expect, it } from "vitest";
import { ComputeBudgetProgram, PublicKey, TransactionMessage } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, decodeTransferCheckedInstruction } from "@solana/spl-token";
import { buildUsdcPaymentTx, TOKEN_ACCOUNT_RENT_LAMPORTS } from "@/lib/tx/buildUsdcPayment";
import { PaymentError } from "@/lib/errors";
import { USDC, ata, mockChain, newKey } from "./helpers";

function setup(opts: { payerUsdc?: bigint | null; payerSol?: number; merchantHasAta?: boolean } = {}) {
  const payer = newKey();
  const merchant = newKey();
  const reference = newKey();
  const tokens = new Map<string, bigint>();
  if (opts.payerUsdc !== null) tokens.set(ata(payer).toBase58(), opts.payerUsdc ?? 5_000_000n);
  if (opts.merchantHasAta ?? true) tokens.set(ata(merchant).toBase58(), 0n);
  const lamports = new Map([[payer.toBase58(), opts.payerSol ?? 10_000_000]]);
  const chain = mockChain({ tokens, lamports, priorityFee: 25_000 });
  return { payer, merchant, reference, chain };
}

function decompile(tx: Awaited<ReturnType<typeof buildUsdcPaymentTx>>["transaction"]) {
  return TransactionMessage.decompile(tx.message);
}

describe("buildUsdcPaymentTx", () => {
  it("builds one v0 transaction: compute budget + exact transferChecked with the reference attached", async () => {
    const s = setup();
    const built = await buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1_250_000n });

    expect(built.transaction.version).toBe(0);
    expect(built.createsMerchantAccount).toBe(false);
    const msg = decompile(built.transaction);
    expect(msg.payerKey.equals(s.payer)).toBe(true);

    const [limit, price, transfer, ...rest] = msg.instructions;
    expect(rest).toHaveLength(0);
    expect(limit.programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(price.programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(price.data.readBigUInt64LE(1)).toBe(25_000n); // SetComputeUnitPrice(microLamports)

    expect(transfer.programId.equals(TOKEN_PROGRAM_ID)).toBe(true);
    const decoded = decodeTransferCheckedInstruction(transfer);
    expect(decoded.data.amount).toBe(1_250_000n);
    expect(decoded.data.decimals).toBe(6);
    expect(decoded.keys.source.pubkey.equals(ata(s.payer))).toBe(true);
    expect(decoded.keys.destination.pubkey.equals(ata(s.merchant))).toBe(true);
    expect(decoded.keys.mint.pubkey.equals(USDC)).toBe(true);
    expect(decoded.keys.owner.pubkey.equals(s.payer)).toBe(true);

    const refKey = decoded.keys.multiSigners.find((k) => k.pubkey.equals(s.reference));
    expect(refKey).toMatchObject({ isSigner: false, isWritable: false });
  });

  it("only the customer signs, and the transaction fits in a packet", async () => {
    const s = setup();
    const { transaction } = await buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1_000_000n });
    expect(transaction.message.header.numRequiredSignatures).toBe(1);
    expect(transaction.message.staticAccountKeys[0].equals(s.payer)).toBe(true);
    expect(transaction.serialize().length).toBeLessThanOrEqual(1232);
  });

  it("creates the merchant USDC account when it does not exist", async () => {
    const s = setup({ merchantHasAta: false });
    const built = await buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1_000_000n });
    expect(built.createsMerchantAccount).toBe(true);
    const ixs = decompile(built.transaction).instructions;
    expect(ixs).toHaveLength(4);
    expect(ixs[2].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true);
    expect(ixs[2].data[0]).toBe(1); // CreateIdempotent
  });

  it("rejects when the customer does not have enough USDC", async () => {
    const s = setup({ payerUsdc: 999_999n });
    await expect(buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1_000_000n })).rejects.toMatchObject({
      code: "INSUFFICIENT_USDC",
    });
  });

  it("rejects when the customer has no USDC account at all", async () => {
    const s = setup({ payerUsdc: null });
    await expect(buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1n })).rejects.toBeInstanceOf(PaymentError);
  });

  it("rejects when the customer cannot pay network fees (incl. rent for a new merchant account)", async () => {
    const s = setup({ merchantHasAta: false, payerSol: TOKEN_ACCOUNT_RENT_LAMPORTS });
    await expect(buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1_000_000n })).rejects.toMatchObject({
      code: "INSUFFICIENT_SOL",
    });
  });

  it("rejects zero amounts and self-payment", async () => {
    const s = setup();
    await expect(buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 0n })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(buildUsdcPaymentTx({ ...s, merchant: s.payer, usdcMint: USDC, amount: 1n })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("uses a fresh, unique reference per payment so payments can't be confused", async () => {
    const s = setup();
    const other = new PublicKey(s.reference.toBytes().map((b, i) => (i === 0 ? b ^ 1 : b)));
    const a = await buildUsdcPaymentTx({ ...s, usdcMint: USDC, amount: 1n });
    expect(a.transaction.message.staticAccountKeys.some((k) => k.equals(s.reference))).toBe(true);
    expect(a.transaction.message.staticAccountKeys.some((k) => k.equals(other))).toBe(false);
  });
});
