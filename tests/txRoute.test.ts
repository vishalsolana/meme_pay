import { beforeEach, describe, expect, it, vi } from "vitest";
import { VersionedTransaction } from "@solana/web3.js";
import { decodeTransferCheckedInstruction } from "@solana/spl-token";
import { TransactionMessage } from "@solana/web3.js";
import { BONK, JUPITER_PROGRAM, USDC, ata, mockChain, mockJupiter, newKey } from "./helpers";

const merchant = newKey();
const reference = newKey();
const payer = newKey();

const payment = {
  id: "pay_1",
  amountUsdc: 2_500_000n,
  reference: reference.toBase58(),
  status: "PENDING",
  expiresAt: new Date(Date.now() + 60_000),
  merchant: { name: "Corner Coffee", wallet: merchant.toBase58() },
};

vi.mock("@/lib/payments", async (orig) => {
  const actual = await orig<typeof import("@/lib/payments")>();
  return { ...actual, getPaymentWithMerchant: vi.fn(async () => payment) };
});
vi.mock("@/lib/chain", async (orig) => ({
  ...(await orig<typeof import("@/lib/chain")>()),
  createChainReader: () =>
    mockChain({
      tokens: new Map([[ata(payer).toBase58(), 3_000_000n]]),
      lamports: new Map([[payer.toBase58(), 1e9]]),
      wallet: [
        { mint: USDC.toBase58(), amount: 3_000_000n, decimals: 6 },
        { mint: BONK, amount: 10n ** 12n, decimals: 5 },
      ],
    }),
}));
vi.mock("@/lib/jupiter", async (orig) => ({
  ...(await orig<typeof import("@/lib/jupiter")>()),
  createJupiterClient: () => mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { symbol: "Bonk", decimals: 5, usdPrice: 0.0000019 } } }).client,
}));

const { GET, POST, OPTIONS } = await import("@/app/api/tx/[paymentId]/route");
const ctx = { params: Promise.resolve({ paymentId: "pay_1" }) };
const post = (body: unknown, query = "") =>
  POST(new Request(`http://x/api/tx/pay_1${query}`, { method: "POST", body: JSON.stringify(body) }), ctx);

beforeEach(() => {
  process.env.APP_URL = "https://pay.example.com";
  process.env.DATABASE_URL = "postgresql://unused";
  process.env.SOLANA_RPC_URL = "https://rpc.example.com";
  process.env.USDC_MINT = USDC.toBase58();
  payment.status = "PENDING";
  payment.expiresAt = new Date(Date.now() + 60_000);
});

describe("Solana Pay transaction request API", () => {
  it("GET returns label and icon, with CORS", async () => {
    const res = await GET(new Request("http://x"), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toEqual({ label: "Meme Pay · Corner Coffee", icon: "https://pay.example.com/logo.png" });
  });

  it("OPTIONS answers the CORS preflight", async () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("POST returns a base64 v0 transaction paying the merchant exactly", async () => {
    const res = await post({ account: payer.toBase58() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.message).toBe("Pay 2.50 USDC to Corner Coffee");

    const tx = VersionedTransaction.deserialize(Buffer.from(body.transaction, "base64"));
    expect(tx.version).toBe(0);
    const msg = TransactionMessage.decompile(tx.message);
    expect(msg.payerKey.equals(payer)).toBe(true);
    const transfer = decodeTransferCheckedInstruction(msg.instructions.at(-1)!);
    expect(transfer.data.amount).toBe(2_500_000n);
    expect(transfer.keys.destination.pubkey.equals(ata(merchant))).toBe(true);
    expect(transfer.keys.multiSigners.some((k) => k.pubkey.equals(reference))).toBe(true);
  });

  it("POST ?mint=<BONK> returns one transaction that swaps BONK and pays the merchant exactly", async () => {
    const res = await post({ account: payer.toBase58() }, `?mint=${BONK}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.message).toMatch(/^Pay 2.50 USDC to Corner Coffee with ~[\d,]+ Bonk$/);
    const msg = TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(body.transaction, "base64")).message);
    expect(msg.instructions.map((i) => i.programId.toBase58())).toContain(JUPITER_PROGRAM);
    const transfer = decodeTransferCheckedInstruction(msg.instructions.at(-1)!);
    expect(transfer.data.amount).toBe(2_500_000n);
    expect(transfer.keys.destination.pubkey.equals(ata(merchant))).toBe(true);
    expect(transfer.keys.multiSigners.some((k) => k.pubkey.equals(reference))).toBe(true);
  });

  it("POST without ?mint uses USDC when the wallet has enough (no swap)", async () => {
    const body = await (await post({ account: payer.toBase58() })).json();
    const msg = TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(body.transaction, "base64")).message);
    expect(msg.instructions.map((i) => i.programId.toBase58())).not.toContain(JUPITER_PROGRAM);
  });

  it("POST rejects an invalid mint", async () => {
    const res = await post({ account: payer.toBase58() }, "?mint=nope");
    expect(res.status).toBe(400);
  });

  it("POST rejects a missing or invalid account", async () => {
    expect((await post({})).status).toBe(400);
    const res = await post({ account: "not-a-key" });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/not a valid Solana address/);
  });

  it("POST explains insufficient balance in a message the wallet can show", async () => {
    payment.amountUsdc = 5_000_000n;
    const res = await post({ account: payer.toBase58() }, `?mint=${USDC.toBase58()}`);
    payment.amountUsdc = 2_500_000n;
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "INSUFFICIENT_USDC", message: expect.stringMatching(/need 5.00, wallet has 3.00/) });
  });

  it("POST refuses expired and already-paid payments", async () => {
    payment.expiresAt = new Date(Date.now() - 1);
    expect((await post({ account: payer.toBase58() })).status).toBe(410);
    payment.status = "PAID";
    expect((await post({ account: payer.toBase58() })).status).toBe(409);
  });
});
