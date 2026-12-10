import { describe, expect, it } from "vitest";
import { ComputeBudgetProgram, PublicKey, TransactionMessage } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, decodeTransferCheckedInstruction } from "@solana/spl-token";
import { buildPaymentTx, MAX_ACCOUNTS_STEPS } from "@/lib/tx/buildPayment";
import { BONK, CLEANUP_PROGRAM, JUPITER_PROGRAM, PUMP, SETUP_PROGRAM, SOL, USDC, ata, mockChain, mockJupiter, newKey, settings } from "./helpers";

function setup(o: { payerUsdc?: bigint; merchantHasAta?: boolean; lamports?: number; wallet?: { mint: string; amount: bigint; decimals: number }[] } = {}) {
  const payer = newKey();
  const merchant = newKey();
  const reference = newKey();
  const tokens = new Map<string, bigint>();
  if (o.payerUsdc !== undefined) tokens.set(ata(payer).toBase58(), o.payerUsdc);
  if (o.merchantHasAta ?? true) tokens.set(ata(merchant).toBase58(), 0n);
  const chain = mockChain({
    tokens,
    lamports: new Map([[payer.toBase58(), o.lamports ?? 50_000_000]]),
    wallet: o.wallet ?? [{ mint: BONK, amount: 10n ** 12n, decimals: 5 }],
    priorityFee: 20_000,
  });
  return { payer, merchant, reference, chain, usdcMint: USDC, amount: 500_000n, settings };
}

const programs = (tx: { message: Parameters<typeof TransactionMessage.decompile>[0] }) =>
  TransactionMessage.decompile(tx.message).instructions.map((i) => i.programId.toBase58());

describe("buildPaymentTx with a swap", () => {
  it("builds ONE transaction: our compute budget, Jupiter setup/swap/cleanup, then the exact merchant transfer with the reference", async () => {
    const s = setup({ merchantHasAta: false });
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { symbol: "Bonk", decimals: 5, usdPrice: 0.0000019 } } });
    const built = await buildPaymentTx({ ...s, inputMint: BONK, jupiter: client });

    expect(built.transaction.version).toBe(0);
    expect(built.transaction.message.header.numRequiredSignatures).toBe(1);
    expect(built.transaction.message.staticAccountKeys[0].equals(s.payer)).toBe(true);
    expect(built.swap).toMatchObject({ mode: "ExactOut", inputSymbol: "Bonk", minOut: 500_000n });

    const cb = ComputeBudgetProgram.programId.toBase58();
    expect(programs(built.transaction)).toEqual([cb, cb, SETUP_PROGRAM, JUPITER_PROGRAM, CLEANUP_PROGRAM, ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), CLEANUP_PROGRAM]);

    const ixs = TransactionMessage.decompile(built.transaction.message).instructions;
    // Jupiter's estimate (150k) + room for our instructions; Jupiter's own budget instructions are not included.
    expect(ixs[0].data.readUInt32LE(1)).toBe(200_000);
    expect(ixs.filter((i) => i.programId.equals(ComputeBudgetProgram.programId))).toHaveLength(2);

    const transfer = decodeTransferCheckedInstruction(ixs.at(-1)!);
    expect(transfer.data.amount).toBe(500_000n);
    expect(transfer.keys.source.pubkey.equals(ata(s.payer))).toBe(true);
    expect(transfer.keys.destination.pubkey.equals(ata(s.merchant))).toBe(true);
    expect(transfer.keys.multiSigners.find((k) => k.pubkey.equals(s.reference))).toMatchObject({ isSigner: false, isWritable: false });
  });

  it("pays a pump.fun token through the ExactIn fallback", async () => {
    const s = setup({ wallet: [{ mint: PUMP, amount: 10n ** 15n, decimals: 6 }] });
    const { client } = mockJupiter({ rates: { [PUMP]: 0.0000016 }, exactOut: false, meta: { [PUMP]: { symbol: "MOIN", usdPrice: 0.0000017 } } });
    const built = await buildPaymentTx({ ...s, inputMint: PUMP, jupiter: client });
    expect(built.swap?.mode).toBe("ExactIn");
    expect(built.swap!.minOut >= 500_000n).toBe(true);
    const transfer = decodeTransferCheckedInstruction(TransactionMessage.decompile(built.transaction.message).instructions.at(-1)!);
    expect(transfer.data.amount).toBe(500_000n); // merchant still gets exactly the amount
  });

  it("asks Jupiter for simpler routes until the transaction fits in 1232 bytes", async () => {
    const s = setup();
    const { client, calls } = mockJupiter({ rates: { [BONK]: 0.019 }, swapAccounts: 60 });
    await expect(buildPaymentTx({ ...s, inputMint: BONK, jupiter: client })).rejects.toMatchObject({ code: "TX_TOO_LARGE" });
    expect([...new Set(calls.map((c) => c.maxAccounts))]).toEqual(MAX_ACCOUNTS_STEPS);
  });

  it("keeps SOL aside for fees when paying with SOL, and checks the SOL needed", async () => {
    const s = setup({ lamports: 9_000_000, wallet: [] });
    const { client } = mockJupiter({ rates: { [SOL]: 0.06 } }); // 1 lamport = 0.06 USDC base units (~$60/SOL)
    await expect(buildPaymentTx({ ...s, inputMint: SOL, jupiter: client })).rejects.toMatchObject({ code: "INSUFFICIENT_TOKEN" });

    const rich = setup({ lamports: 100_000_000, wallet: [] });
    const built = await buildPaymentTx({ ...rich, inputMint: SOL, jupiter: client });
    expect(built.swap?.inputSymbol).toBe("SOL");
  });

  it("explains when the customer doesn't hold enough of the token", async () => {
    const s = setup({ wallet: [{ mint: BONK, amount: 1_000n, decimals: 5 }] });
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { symbol: "Bonk", decimals: 5 } } });
    await expect(buildPaymentTx({ ...s, inputMint: BONK, jupiter: client })).rejects.toMatchObject({
      code: "INSUFFICIENT_TOKEN",
      message: expect.stringMatching(/Not enough Bonk: need about [\d.]+ Bonk/),
    });
  });

  it("refuses denylisted tokens", async () => {
    const s = setup();
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 } });
    await expect(
      buildPaymentTx({ ...s, settings: { ...settings, denylist: new Set([BONK]) }, inputMint: BONK, jupiter: client }),
    ).rejects.toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
  });

  it("turns a Jupiter outage into a retryable error", async () => {
    const s = setup();
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, fail: "swap" });
    await expect(buildPaymentTx({ ...s, inputMint: BONK, jupiter: client })).rejects.toMatchObject({ code: "SWAP_UNAVAILABLE", status: 503 });
  });
});

describe("hidden pool fees (e.g. PumpSwap SellV2 delivers ~1% less than Jupiter quotes)", () => {
  function hiddenFeeSetup(lossFraction: number | "fail") {
    const payer = newKey();
    const merchant = newKey();
    const jup = mockJupiter({ rates: { [PUMP]: 0.0000016 }, exactOut: false, meta: { [PUMP]: { symbol: "OAI", usdPrice: 0.0000017 } } });
    const chain = mockChain({
      tokens: new Map([[ata(merchant).toBase58(), 0n]]),
      lamports: new Map([[payer.toBase58(), 50_000_000]]),
      wallet: [{ mint: PUMP, amount: 10n ** 15n, decimals: 6 }],
      // The pool really pays out (1 - loss) of what the most recent quote promised.
      simulate: async () => {
        if (lossFraction === "fail") return { ok: false, amounts: [null] };
        const q = jup.swapQuotes.at(-1)!;
        return { ok: true, amounts: [BigInt(Math.floor(Number(q.outAmount) * (1 - lossFraction)))] };
      },
    });
    return { payer, merchant, reference: newKey(), chain, usdcMint: USDC, amount: 200_000n, settings, inputMint: PUMP, jupiter: jup.client, jup };
  }

  it("measures the real output and widens slippage so the guaranteed minimum is actually reachable", async () => {
    const s = hiddenFeeSetup(0.01);
    const built = await buildPaymentTx(s);
    const finalQuote = s.jup.swapQuotes.at(-1)!;
    expect(finalQuote.slippageBps).toBeGreaterThan(100 + 100); // 1% normal + ~1% measured loss
    const realOut = Math.floor(Number(finalQuote.outAmount) * 0.99);
    expect(BigInt(finalQuote.otherAmountThreshold) <= BigInt(realOut)).toBe(true); // swap won't hit SlippageToleranceExceeded
    expect(built.swap!.minOut >= 200_000n).toBe(true); // merchant still covered
  });

  it("does nothing extra when the pool delivers what Jupiter quoted", async () => {
    const s = hiddenFeeSetup(0);
    await buildPaymentTx(s);
    expect(s.jup.swapQuotes.at(-1)!.slippageBps).toBe(100);
  });

  it("refuses tokens that lose more than 10% when sold (tax tokens)", async () => {
    await expect(buildPaymentTx(hiddenFeeSetup(0.2))).rejects.toMatchObject({ code: "PRICE_IMPACT_TOO_HIGH", message: expect.stringMatching(/20\.0% to fees/) });
  });

  it("refuses tokens whose test sale fails (honeypots)", async () => {
    await expect(buildPaymentTx(hiddenFeeSetup("fail"))).rejects.toMatchObject({ code: "NO_ROUTE", message: "OAI can't be sold right now." });
  });
});

describe("buildPaymentTx automatic token choice (Solana Pay QR scanned in a wallet)", () => {
  it("uses plain USDC when the wallet has enough: no swap", async () => {
    const s = setup({ payerUsdc: 600_000n, wallet: [{ mint: USDC.toBase58(), amount: 600_000n, decimals: 6 }, { mint: BONK, amount: 10n ** 12n, decimals: 5 }] });
    const { client, calls } = mockJupiter({ rates: { [BONK]: 0.019 } });
    const built = await buildPaymentTx({ ...s, jupiter: client });
    expect(built.inputMint).toBe(USDC.toBase58());
    expect(built.swap).toBeUndefined();
    expect(programs(built.transaction)).not.toContain(JUPITER_PROGRAM);
    expect(calls.length).toBeGreaterThan(0); // BONK was quoted as an option, but USDC wins
  });

  it("swaps the best meme token when USDC is not enough", async () => {
    const s = setup({ payerUsdc: 100n, wallet: [{ mint: USDC.toBase58(), amount: 100n, decimals: 6 }, { mint: BONK, amount: 10n ** 12n, decimals: 5 }] });
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { symbol: "Bonk", decimals: 5, usdPrice: 0.0000019 } } });
    const built = await buildPaymentTx({ ...s, jupiter: client });
    expect(built.inputMint).toBe(BONK);
    expect(programs(built.transaction)).toContain(JUPITER_PROGRAM);
  });

  it("explains when nothing in the wallet can pay", async () => {
    const s = setup({ wallet: [{ mint: BONK, amount: 10n, decimals: 5 }], lamports: 1_000_000 });
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { usdPrice: 0.0000019, decimals: 5 } } });
    await expect(buildPaymentTx({ ...s, jupiter: client })).rejects.toMatchObject({ code: "NO_PAYMENT_OPTION" });
  });
});
