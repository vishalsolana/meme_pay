import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, TransactionMessage } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, decodeTransferCheckedInstruction, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { buildPaymentTx, expectedSetupFee } from "@/lib/tx/buildPayment";
import { TOKEN_ACCOUNT_RENT_LAMPORTS } from "@/lib/tx/buildUsdcPayment";
import { rentInUsdc, type SponsorInfo } from "@/lib/tx/sponsorTx";
import { recordSponsored, resetGasWallet, sponsorFor } from "@/lib/gasWallet";
import { resetConfigCache } from "@/lib/config";
import { PaymentError } from "@/lib/errors";
import type { JupiterClient } from "@/lib/jupiter";
import { BONK, SOL, USDC, ata, mockChain, mockJupiter, newKey, settings } from "./helpers";

const SYSTEM = "11111111111111111111111111111111";
const SOL_PRICE = 150;

function makeSponsor(maxFeeLamports = 100_000): SponsorInfo {
  const publicKey = newKey();
  return { publicKey, usdcAccount: ata(publicKey), solUsdPrice: SOL_PRICE, maxFeeLamports };
}

/** Jupiter mock whose setup creates the customer's account for `createMint` the way the real API does. */
function withRealisticSetup(client: JupiterClient, createMint: string): JupiterClient {
  return {
    ...client,
    async swapInstructions(quote, user) {
      const si = await client.swapInstructions(quote, user);
      const k = (pubkey: string, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable });
      si.setupInstructions = [
        {
          programId: ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
          accounts: [
            k(user.toBase58(), true, true),
            k(ata(user, new PublicKey(createMint)).toBase58(), false, true),
            k(user.toBase58()),
            k(createMint),
            k(SYSTEM),
            k(TOKEN_PROGRAM_ID.toBase58()),
          ],
          data: Buffer.from([1]).toString("base64"),
        },
      ];
      return si;
    },
  };
}

function setup(o: { payerUsdc?: bigint; merchantHasAta?: boolean; lamports?: number; priorityFee?: number } = {}) {
  const payer = newKey();
  const merchant = newKey();
  const tokens = new Map<string, bigint>();
  if (o.payerUsdc !== undefined) tokens.set(ata(payer).toBase58(), o.payerUsdc);
  if (o.merchantHasAta ?? true) tokens.set(ata(merchant).toBase58(), 0n);
  const chain = mockChain({
    tokens,
    lamports: new Map([[payer.toBase58(), o.lamports ?? 0]]),
    wallet: [{ mint: BONK, amount: 10n ** 12n, decimals: 5 }],
    priorityFee: o.priorityFee ?? 20_000,
  });
  return { payer, merchant, reference: newKey(), chain, usdcMint: USDC, amount: 500_000n, settings };
}

const decompiled = (tx: { message: Parameters<typeof TransactionMessage.decompile>[0] }) => TransactionMessage.decompile(tx.message);
const bonkJupiter = () => mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { symbol: "Bonk", decimals: 5, usdPrice: 0.0000019 } } });

describe("gas wallet pays the network fee", () => {
  it("swap: gas wallet is fee payer and funds new accounts; customer needs zero SOL and repays rent in USDC", async () => {
    const s = setup({ merchantHasAta: false, lamports: 0 }); // customer has no SOL and no USDC account
    const sponsor = makeSponsor();
    const jup = withRealisticSetup(bonkJupiter().client, USDC.toBase58());
    const built = await buildPaymentTx({ ...s, inputMint: BONK, jupiter: jup, sponsor });

    const msg = built.transaction.message;
    expect(built.sponsored).toBe(true);
    expect(msg.header.numRequiredSignatures).toBe(2);
    expect(msg.staticAccountKeys[0].equals(sponsor.publicKey)).toBe(true); // fee payer
    expect(msg.staticAccountKeys[1].equals(s.payer)).toBe(true); // customer still signs for their tokens

    const ixs = decompiled(built.transaction).instructions;
    const creates = ixs.filter((i) => i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
    expect(creates).toHaveLength(2); // customer's USDC account (Jupiter) + merchant's (ours)
    for (const c of creates) expect(c.keys[0].pubkey.equals(sponsor.publicKey)).toBe(true);

    // Two new accounts -> customer repays 2 x rent in USDC, and the swap is sized to cover it.
    const fee = rentInUsdc(2 * TOKEN_ACCOUNT_RENT_LAMPORTS, SOL_PRICE);
    expect(built.setupFeeUsdc).toBe(fee);
    expect(built.swap!.minOut >= s.amount + fee).toBe(true);
    const merchantPay = decodeTransferCheckedInstruction(ixs.at(-2)!);
    expect(merchantPay.data.amount).toBe(500_000n);
    const repay = decodeTransferCheckedInstruction(ixs.at(-1)!);
    expect(repay.keys.destination.pubkey.equals(sponsor.usdcAccount)).toBe(true);
    expect(repay.keys.owner.pubkey.equals(s.payer)).toBe(true);
    expect(repay.data.amount).toBe(fee);
  });

  it("no new accounts: no repayment at all, the payment is completely free", async () => {
    const s = setup({ payerUsdc: 0n, lamports: 0 });
    const built = await buildPaymentTx({ ...s, inputMint: BONK, jupiter: bonkJupiter().client, sponsor: makeSponsor() });
    expect(built.setupFeeUsdc).toBe(0n);
    const ixs = decompiled(built.transaction).instructions;
    expect(decodeTransferCheckedInstruction(ixs.at(-1)!).data.amount).toBe(500_000n); // last ix is the merchant payment
  });

  it("leaves wrapped-SOL accounts to the customer (closed and refunded to them in the same transaction)", async () => {
    const s = setup({ payerUsdc: 0n, lamports: 2_000_000_000 });
    const sponsor = makeSponsor();
    const { client } = mockJupiter({ rates: { [SOL]: 0.15 }, meta: { [SOL]: { symbol: "SOL", decimals: 9, usdPrice: 150 } } });
    const built = await buildPaymentTx({ ...s, inputMint: SOL, jupiter: withRealisticSetup(client, SOL), sponsor });
    const wsolCreate = decompiled(built.transaction).instructions.find((i) => i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID))!;
    expect(wsolCreate.keys[0].pubkey.equals(s.payer)).toBe(true);
    expect(built.transaction.message.staticAccountKeys[0].equals(sponsor.publicKey)).toBe(true);
  });

  it("USDC payment: free for a customer with zero SOL; repays the merchant account rent when it's new", async () => {
    const sponsor = makeSponsor();
    const s = setup({ payerUsdc: 5_000_000n, merchantHasAta: false, lamports: 0 });
    const built = await buildPaymentTx({ ...s, inputMint: USDC.toBase58(), jupiter: bonkJupiter().client, sponsor });
    expect(built.transaction.message.staticAccountKeys[0].equals(sponsor.publicKey)).toBe(true);
    const fee = rentInUsdc(TOKEN_ACCOUNT_RENT_LAMPORTS, SOL_PRICE);
    expect(built.setupFeeUsdc).toBe(fee);
    const ixs = decompiled(built.transaction).instructions;
    expect(ixs.find((i) => i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID))!.keys[0].pubkey.equals(sponsor.publicKey)).toBe(true);
    expect(decodeTransferCheckedInstruction(ixs.at(-1)!).data.amount).toBe(fee);

    // Same bill, but the customer can't cover bill + deposit.
    const poor = setup({ payerUsdc: 500_000n, merchantHasAta: false, lamports: 0 });
    await expect(buildPaymentTx({ ...poor, inputMint: USDC.toBase58(), jupiter: bonkJupiter().client, sponsor })).rejects.toMatchObject({
      code: "INSUFFICIENT_USDC",
    });
  });

  it("caps the priority fee so one transaction never costs the gas wallet more than its budget", async () => {
    const sponsor = makeSponsor(50_000);
    const s = setup({ payerUsdc: 0n, priorityFee: 5_000_000 }); // fee market spike
    const built = await buildPaymentTx({ ...s, inputMint: BONK, jupiter: bonkJupiter().client, sponsor });
    const ixs = decompiled(built.transaction).instructions;
    const cu = ixs[0].data.readUInt32LE(1);
    const price = Number(ixs[1].data.readBigUInt64LE(1));
    expect(ixs[1].programId.equals(ComputeBudgetProgram.programId)).toBe(true);
    expect(10_000 + Math.ceil((cu * price) / 1e6)).toBeLessThanOrEqual(50_000);
  });

  it("without a gas wallet the customer still needs SOL (unchanged behaviour)", async () => {
    const s = setup({ payerUsdc: 0n, lamports: 0 });
    const err = await buildPaymentTx({ ...s, inputMint: BONK, jupiter: bonkJupiter().client }).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentError);
    expect(err.code).toBe("INSUFFICIENT_SOL");
  });

  it("prices the token list with the same deposit the builder will charge", async () => {
    const s = setup({ merchantHasAta: false });
    const sponsor = makeSponsor();
    expect(await expectedSetupFee({ ...s, sponsor })).toBe(rentInUsdc(2 * TOKEN_ACCOUNT_RENT_LAMPORTS, SOL_PRICE));
    expect(await expectedSetupFee(s)).toBe(0n);
  });

  it("rent in USDC: 0.00203928 SOL at $150 with a 3% buffer", () => {
    expect(rentInUsdc(TOKEN_ACCOUNT_RENT_LAMPORTS, 150)).toBe(315_069n); // 0.00203928 × 150 × 1.03 = 0.3150688 → $0.315069
    expect(rentInUsdc(0, 150)).toBe(0n);
  });
});

describe("sponsorFor", () => {
  const kp = Keypair.generate();
  const path = join(mkdtempSync(join(tmpdir(), "gas-")), "gas.json");
  writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)));
  const jup = mockJupiter({ meta: { [SOL]: { symbol: "SOL", decimals: 9, usdPrice: 150 } } }).client;
  const chainWith = (lamports: number, hasUsdcAccount = true) =>
    mockChain({
      lamports: new Map([[kp.publicKey.toBase58(), lamports]]),
      tokens: hasUsdcAccount ? new Map([[ata(kp.publicKey).toBase58(), 0n]]) : new Map(),
    });

  beforeEach(() => {
    process.env.APP_URL = "https://pay.example.com";
    process.env.DATABASE_URL = "postgresql://unused";
    process.env.SOLANA_RPC_URL = "https://rpc.example.com";
    process.env.GAS_WALLET_KEYPAIR_PATH = path;
    process.env.GAS_MAX_PER_WALLET = "2";
    resetConfigCache();
    resetGasWallet();
  });

  it("sponsors when funded, with the wallet's own USDC account for repayments", async () => {
    const r = await sponsorFor(newKey(), chainWith(1e9), jup);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.info.publicKey.equals(kp.publicKey)).toBe(true);
      expect(r.info.usdcAccount.equals(ata(kp.publicKey))).toBe(true);
      expect(r.info.solUsdPrice).toBe(150);
    }
  });

  it("pauses when the balance is low or the USDC account is missing", async () => {
    expect(await sponsorFor(newKey(), chainWith(1_000_000), jup)).toMatchObject({ ok: false, reason: "gas wallet balance low" });
    resetGasWallet();
    expect(await sponsorFor(newKey(), chainWith(1e9, false), jup)).toMatchObject({ ok: false, reason: "gas wallet has no USDC account" });
  });

  it("limits sponsored transactions per customer wallet", async () => {
    const payer = newKey();
    recordSponsored(payer);
    recordSponsored(payer);
    expect(await sponsorFor(payer, chainWith(1e9), jup)).toMatchObject({ ok: false, reason: "per-wallet limit reached" });
    expect((await sponsorFor(newKey(), chainWith(1e9), jup)).ok).toBe(true);
  });

  it("is off without a keypair file", async () => {
    process.env.GAS_WALLET_KEYPAIR_PATH = "";
    resetConfigCache();
    expect((await sponsorFor(newKey(), chainWith(1e9), jup)).ok).toBe(false);
  });
});
