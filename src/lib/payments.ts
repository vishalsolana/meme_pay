import { createHash, randomBytes } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { encodeURL } from "@solana/pay";
import type { Merchant, Payment } from "@/generated/prisma/client";
import { getDb } from "./db";
import { getConfig } from "./config";
import { PaymentError } from "./errors";
import { formatUsdc, parseUsdcAmount } from "./amount";
import { findReferenceSignatures, getTransaction } from "./chain";
import { verifyPaymentTransaction } from "./verify";

/** After a payment expires we keep checking the chain for a while, in case a transaction built just before expiry lands. */
const LATE_PAYMENT_GRACE_MS = 3 * 60_000;
/** Don't hit the RPC for the same payment more often than this, however many browsers are polling. */
const MIN_CHECK_INTERVAL_MS = 2_000;

export function parsePublicKey(value: unknown, field: string): PublicKey {
  if (typeof value !== "string") throw new PaymentError("BAD_REQUEST", `${field} is required.`);
  try {
    return new PublicKey(value);
  } catch {
    throw new PaymentError("BAD_REQUEST", `${field} is not a valid Solana address.`);
  }
}

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

// ---------- Merchants ----------

export async function createMerchant(input: { name?: unknown; wallet?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 1 || name.length > 80) throw new PaymentError("BAD_REQUEST", "name must be 1-80 characters.");
  const wallet = parsePublicKey(input.wallet, "wallet");

  const dashboardKey = `mp_${randomBytes(24).toString("base64url")}`;
  const merchant = await getDb().merchant.create({
    data: { name, wallet: wallet.toBase58(), dashboardKeyHash: hashKey(dashboardKey) },
  });
  return { merchant: publicMerchant(merchant), dashboardKey };
}

export async function authenticateMerchant(authHeader: string | null): Promise<Merchant> {
  const key = authHeader?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!key) throw new PaymentError("UNAUTHORIZED", "Missing dashboard key.");
  const merchant = await getDb().merchant.findUnique({ where: { dashboardKeyHash: hashKey(key) } });
  if (!merchant) throw new PaymentError("UNAUTHORIZED", "Invalid dashboard key.");
  return merchant;
}

export const publicMerchant = (m: Merchant) => ({ id: m.id, name: m.name, wallet: m.wallet });

/** Totals for the merchant panel. */
export async function merchantSummary(merchant: Merchant) {
  const db = getDb();
  const dayAgo = new Date(Date.now() - 24 * 3600_000);
  const [paid, paid24h, pending] = await Promise.all([
    db.payment.aggregate({ where: { merchantId: merchant.id, status: "PAID" }, _sum: { amountUsdc: true }, _count: { _all: true } }),
    db.payment.aggregate({
      where: { merchantId: merchant.id, status: "PAID", paidAt: { gte: dayAgo } },
      _sum: { amountUsdc: true },
      _count: { _all: true },
    }),
    db.payment.count({ where: { merchantId: merchant.id, status: "PENDING", expiresAt: { gt: new Date() } } }),
  ]);
  return {
    merchant: publicMerchant(merchant),
    stats: {
      paidCount: paid._count._all,
      paidVolume: formatUsdc(paid._sum.amountUsdc ?? 0n),
      paid24hCount: paid24h._count._all,
      paid24hVolume: formatUsdc(paid24h._sum.amountUsdc ?? 0n),
      pending,
    },
  };
}

// ---------- Payments ----------

export async function createPayment(merchant: Merchant, input: { amount?: unknown; currency?: unknown; label?: unknown }) {
  const currency = typeof input.currency === "string" ? input.currency.toUpperCase() : "USD";
  // Step 1: USD only, 1 USD = 1 USDC. INR conversion arrives with the dashboard (step 4).
  if (currency !== "USD" && currency !== "USDC") throw new PaymentError("BAD_REQUEST", "Only USD is supported for now.");
  if (typeof input.amount !== "string" && typeof input.amount !== "number") {
    throw new PaymentError("BAD_REQUEST", "amount is required, e.g. \"1.50\".");
  }
  let amountUsdc: bigint;
  try {
    amountUsdc = parseUsdcAmount(String(input.amount));
  } catch (e) {
    throw new PaymentError("BAD_REQUEST", (e as Error).message);
  }
  if (amountUsdc < 10_000n) throw new PaymentError("BAD_REQUEST", "Minimum amount is 0.01.");
  if (amountUsdc > 10_000_000_000n) throw new PaymentError("BAD_REQUEST", "Maximum amount is 10,000.");
  const label = typeof input.label === "string" ? input.label.trim().slice(0, 100) || null : null;

  const payment = await getDb().payment.create({
    data: {
      merchantId: merchant.id,
      amountUsdc,
      fiatAmount: formatUsdc(amountUsdc),
      fiatCurrency: "USD",
      label,
      reference: Keypair.generate().publicKey.toBase58(),
      expiresAt: new Date(Date.now() + getConfig().PAYMENT_TTL_MINUTES * 60_000),
    },
  });
  return publicPayment(payment, merchant);
}

export async function getPaymentWithMerchant(id: string) {
  const payment = await getDb().payment.findUnique({ where: { id }, include: { merchant: true } });
  if (!payment) throw new PaymentError("NOT_FOUND", "Payment not found.");
  return payment;
}

/** How many open payments one list request checks on-chain (each check is throttled per payment anyway). */
const MAX_LIST_REFRESHES = 5;

export async function listPayments(merchant: Merchant, limit = 50) {
  // Open payments only flip to PAID when someone checks the chain. The customer's page does,
  // but it may be closed already, so the merchant's list checks the most recent open ones too.
  const open = await getDb().payment.findMany({
    where: {
      merchantId: merchant.id,
      OR: [{ status: "PENDING" }, { status: "EXPIRED", expiresAt: { gt: new Date(Date.now() - LATE_PAYMENT_GRACE_MS) } }],
    },
    orderBy: { createdAt: "desc" },
    take: MAX_LIST_REFRESHES,
    select: { id: true },
  });
  await Promise.all(
    open.map((p) => refreshPaymentStatus(p.id).catch((e) => console.warn(`[payment ${p.id}] refresh failed`, e))),
  );

  const rows = await getDb().payment.findMany({
    where: { merchantId: merchant.id },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
  });
  return rows.map((p) => publicPayment(p, merchant));
}

/** Safe to show to anyone holding the payment link. */
export function publicPayment(p: Payment, m: Merchant) {
  const { APP_URL } = getConfig();
  return {
    id: p.id,
    status: p.status,
    amountUsdc: formatUsdc(p.amountUsdc),
    fiatAmount: p.fiatAmount,
    fiatCurrency: p.fiatCurrency,
    label: p.label,
    merchant: { name: m.name, wallet: m.wallet },
    reference: p.reference,
    signature: p.signature,
    payer: p.payer,
    paidAt: p.paidAt?.toISOString() ?? null,
    expiresAt: p.expiresAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
    payUrl: `${APP_URL}/pay/${p.id}`,
    /** Opens the pay page inside Phantom's browser (wallet already there), where the customer picks a token. */
    phantomUrl: `https://phantom.app/ul/browse/${encodeURIComponent(`${APP_URL}/pay/${p.id}`)}?ref=${encodeURIComponent(APP_URL)}`,
    solanaPayUrl: encodeURL({ link: new URL(`${APP_URL}/api/tx/${p.id}`) }).toString(),
  };
}

/** Throws unless the payment can still be paid. */
export function assertPayable(p: Payment) {
  if (p.status === "PAID") throw new PaymentError("PAYMENT_ALREADY_PAID", "This payment is already paid.");
  if (p.status === "EXPIRED" || p.expiresAt.getTime() <= Date.now()) {
    throw new PaymentError("PAYMENT_EXPIRED", "This payment request has expired. Ask the merchant for a new QR code.");
  }
}

const lastChecked = new Map<string, number>();

/**
 * Look for the payment on-chain, verify it, and update the status.
 * PENDING -> PAID only after verifyPaymentTransaction confirms the merchant got the full amount.
 */
export async function refreshPaymentStatus(id: string) {
  const payment = await getPaymentWithMerchant(id);
  const now = Date.now();
  const expiry = payment.expiresAt.getTime();
  const shouldCheckChain =
    payment.status === "PENDING" || (payment.status === "EXPIRED" && now < expiry + LATE_PAYMENT_GRACE_MS);
  if (!shouldCheckChain || now - (lastChecked.get(id) ?? 0) < MIN_CHECK_INTERVAL_MS) return payment;
  lastChecked.set(id, now);

  const { USDC_MINT } = getConfig();
  const expected = {
    merchant: new PublicKey(payment.merchant.wallet),
    usdcMint: new PublicKey(USDC_MINT),
    amount: payment.amountUsdc,
    reference: new PublicKey(payment.reference),
  };

  for (const signature of await findReferenceSignatures(expected.reference)) {
    const result = verifyPaymentTransaction(await getTransaction(signature), expected);
    if (!result.ok) {
      console.warn(`[payment ${id}] signature ${signature} rejected: ${result.reason}`);
      continue;
    }
    // Conditional update: only one poller can flip it to PAID.
    // signature is UNIQUE, so one transaction can never settle two payments
    // (e.g. a single $1 transfer carrying the references of two $1 payments).
    try {
      await getDb().payment.updateMany({
        where: { id, status: { in: ["PENDING", "EXPIRED"] } },
        data: { status: "PAID", signature, payer: result.payer, paidAt: new Date() },
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") {
        console.warn(`[payment ${id}] signature ${signature} already settled another payment`);
        continue;
      }
      throw e;
    }
    lastChecked.delete(id);
    return getPaymentWithMerchant(id);
  }

  if (payment.status === "PENDING" && now >= expiry) {
    await getDb().payment.updateMany({ where: { id, status: "PENDING" }, data: { status: "EXPIRED" } });
    return getPaymentWithMerchant(id);
  }
  return payment;
}
