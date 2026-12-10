import type { PaymentStatus, Prisma } from "@/generated/prisma/client";
import { getDb } from "./db";
import { formatUsdc } from "./amount";

const STATUSES: PaymentStatus[] = ["PENDING", "PAID", "EXPIRED"];


export interface AdminFilters {
  status?: string;
  merchant?: string;
  q?: string;
}

export async function getAdminOverview() {
  const db = getDb();
  const dayAgo = new Date(Date.now() - 24 * 3600_000);
  const [merchants, byStatus, paid, paid24h, perMerchant, paidPerMerchant, stalePending] = await Promise.all([
    db.merchant.findMany({ orderBy: { createdAt: "desc" } }),
    db.payment.groupBy({ by: ["status"], _count: { _all: true } }),
    db.payment.aggregate({ where: { status: "PAID" }, _sum: { amountUsdc: true }, _count: { _all: true } }),
    db.payment.aggregate({ where: { status: "PAID", paidAt: { gte: dayAgo } }, _sum: { amountUsdc: true }, _count: { _all: true } }),
    db.payment.groupBy({ by: ["merchantId"], _count: { _all: true } }),
    db.payment.groupBy({ by: ["merchantId"], where: { status: "PAID" }, _count: { _all: true }, _sum: { amountUsdc: true } }),
    // Still PENDING in the database but past expiry (nobody has polled them since): show as expired.
    db.payment.count({ where: { status: "PENDING", expiresAt: { lte: new Date() } } }),
  ]);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, byStatus.find((b) => b.status === s)?._count._all ?? 0]));
  counts.PENDING -= stalePending;
  counts.EXPIRED += stalePending;
  const total = perMerchant.reduce((n, m) => n + m._count._all, 0);
  return {
    stats: {
      merchants: merchants.length,
      payments: total,
      ...counts,
      paidVolume: formatUsdc(paid._sum.amountUsdc ?? 0n),
      paid24hCount: paid24h._count._all,
      paid24hVolume: formatUsdc(paid24h._sum.amountUsdc ?? 0n),
    } as Record<string, string | number>,
    merchants: merchants.map((m) => {
      const all = perMerchant.find((x) => x.merchantId === m.id);
      const done = paidPerMerchant.find((x) => x.merchantId === m.id);
      return {
        id: m.id,
        name: m.name,
        wallet: m.wallet,
        createdAt: m.createdAt.toISOString(),
        payments: all?._count._all ?? 0,
        paid: done?._count._all ?? 0,
        volume: formatUsdc(done?._sum.amountUsdc ?? 0n),
      };
    }),
  };
}

export async function getAdminPayments(f: AdminFilters, take = 200) {
  const where: Prisma.PaymentWhereInput = {};
  const now = new Date();
  const and: Prisma.PaymentWhereInput[] = [];
  if (f.status === "PAID") and.push({ status: "PAID" });
  if (f.status === "PENDING") and.push({ status: "PENDING", expiresAt: { gt: now } });
  if (f.status === "EXPIRED") and.push({ OR: [{ status: "EXPIRED" }, { status: "PENDING", expiresAt: { lte: now } }] });
  if (f.merchant) where.merchantId = f.merchant;
  const q = f.q?.trim();
  if (q) {
    and.push({ OR: [
      { id: q },
      { signature: q },
      { payer: q },
      { reference: q },
      { label: { contains: q, mode: "insensitive" } },
    ] });
  }
  if (and.length) where.AND = and;
  const rows = await getDb().payment.findMany({ where, orderBy: { createdAt: "desc" }, take, include: { merchant: true } });
  return rows.map((p) => ({
    id: p.id,
    merchantId: p.merchantId,
    merchantName: p.merchant.name,
    amount: formatUsdc(p.amountUsdc),
    label: p.label,
    status: p.status,
    payer: p.payer,
    signature: p.signature,
    createdAt: p.createdAt.toISOString(),
    paidAt: p.paidAt?.toISOString() ?? null,
    expired: p.status === "PENDING" && p.expiresAt.getTime() < Date.now(),
  }));
}
