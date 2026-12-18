import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { ADMIN_COOKIE, adminEnabled, verifyAdminSession } from "@/lib/admin";
import { getAdminOverview, getAdminPayments } from "@/lib/adminData";
import { getConfig } from "@/lib/config";
import { createChainReader } from "@/lib/chain";
import { gasWalletStatus } from "@/lib/gasWallet";
import { explorerUrl, fmtDateIST, short, Stat, StatusBadge } from "@/components/ui";
import { AdminLogin, AdminLogout } from "./AdminLogin";
import { SettingsForm } from "./SettingsForm";
import { getSiteSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin · Meme Pay", robots: { index: false, follow: false } };

type Search = { status?: string; merchant?: string; q?: string };

export default async function AdminPage({ searchParams }: { searchParams: Promise<Search> }) {
  if (!adminEnabled()) {
    return (
      <main className="mx-auto max-w-md p-6 text-zinc-600">
        The admin panel is off. Set <code>ADMIN_PASSWORD</code> (12+ characters) in <code>.env</code> and restart.
      </main>
    );
  }
  if (!verifyAdminSession((await cookies()).get(ADMIN_COOKIE)?.value)) return <AdminLogin />;

  const sp = await searchParams;
  const { SOLANA_CLUSTER: cluster } = getConfig();
  const [{ stats, merchants }, payments, gas, site] = await Promise.all([
    getAdminOverview(),
    getAdminPayments(sp),
    gasWalletStatus(createChainReader()).catch((e) => ({ configured: false as const, error: `RPC error: ${(e as Error).message}` })),
    getSiteSettings(),
  ]);
  const href = (patch: Search) => {
    const next = { ...sp, ...patch };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    return `/admin${qs ? `?${qs}` : ""}`;
  };
  const filteredMerchant = merchants.find((m) => m.id === sp.merchant);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <img src="/logo-192.png" alt="" className="h-8 w-8" />
          <h1 className="text-xl font-semibold">Admin</h1>
          <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-xs text-zinc-600">{cluster}</span>
        </div>
        <AdminLogout />
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Paid volume (all time)" value={`$${stats.paidVolume}`} sub={`${stats.PAID} paid payments`} />
        <Stat label="Paid, last 24 h" value={`$${stats.paid24hVolume}`} sub={`${stats.paid24hCount} payments`} />
        <Stat label="Payments" value={stats.payments} sub={`${stats.PENDING} pending · ${stats.EXPIRED} expired`} />
        <Stat label="Merchants" value={stats.merchants} />
      </section>

      <SettingsForm initial={site} />

      <section className={`rounded-2xl border p-4 ${gas.configured && gas.active ? "border-emerald-200 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Gas wallet (pays customers&apos; network fees)</h2>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${gas.configured && gas.active ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"}`}>
            {gas.configured && gas.active ? "Active: fees are free" : "Off: customers pay fees"}
          </span>
        </div>
        {gas.configured ? (
          <div className="mt-2 grid gap-1 text-sm sm:grid-cols-3">
            <div>
              Address:{" "}
              <a href={explorerUrl("account", gas.address, cluster)} target="_blank" rel="noreferrer" className="font-mono hover:underline" title={gas.address}>
                {short(gas.address, 6)}
              </a>
            </div>
            <div>
              SOL: <b className="tabular-nums">{gas.sol.toFixed(4)}</b>
              {gas.sol < gas.minSol * 2 && <span className="ml-1 text-amber-700">(top up soon, pauses below {gas.minSol})</span>}
            </div>
            <div>USDC (rent repaid): <b className="tabular-nums">{gas.usdc === null ? "no account, run init" : gas.usdc.toFixed(2)}</b></div>
          </div>
        ) : (
          <p className="mt-2 text-sm text-amber-800">Not set up: {gas.error}. See README, &quot;Gas wallet&quot;.</p>
        )}
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white">
        <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">Merchants</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Wallet</th>
                <th className="px-4 py-2 text-right font-medium">Payments</th>
                <th className="px-4 py-2 text-right font-medium">Paid</th>
                <th className="px-4 py-2 text-right font-medium">Volume (USDC)</th>
                <th className="px-4 py-2 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody>
              {merchants.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-zinc-500">No merchants yet.</td></tr>
              )}
              {merchants.map((m) => (
                <tr key={m.id} className="border-t border-zinc-100">
                  <td className="px-4 py-2">
                    <Link href={href({ merchant: m.id })} className="font-medium text-violet-700 hover:underline">{m.name}</Link>
                  </td>
                  <td className="px-4 py-2 font-mono text-xs">
                    <a href={explorerUrl("account", m.wallet, cluster)} target="_blank" rel="noreferrer" className="hover:underline" title={m.wallet}>{short(m.wallet, 6)}</a>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.payments}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.paid}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.volume}</td>
                  <td className="px-4 py-2 text-zinc-500">{fmtDateIST(m.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-4 py-3">
          <h2 className="mr-2 font-semibold">Payments</h2>
          {(["", "PAID", "PENDING", "EXPIRED"] as const).map((s) => (
            <Link
              key={s || "all"}
              href={href({ status: s || undefined })}
              className={`rounded-full px-3 py-1 text-xs ${(sp.status ?? "") === s ? "bg-violet-600 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}
            >
              {s ? s.charAt(0) + s.slice(1).toLowerCase() : "All"}
            </Link>
          ))}
          {filteredMerchant && (
            <Link href={href({ merchant: undefined })} className="rounded-full bg-violet-100 px-3 py-1 text-xs text-violet-800">
              {filteredMerchant.name} ✕
            </Link>
          )}
          <form action="/admin" className="ml-auto flex gap-2">
            {sp.status && <input type="hidden" name="status" value={sp.status} />}
            {sp.merchant && <input type="hidden" name="merchant" value={sp.merchant} />}
            <input
              name="q"
              defaultValue={sp.q ?? ""}
              placeholder="Search id, signature, payer, label"
              className="w-64 rounded-lg border border-zinc-300 px-3 py-1 text-sm outline-none focus:border-violet-500"
            />
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 font-medium">Merchant</th>
                <th className="px-4 py-2 font-medium">Label</th>
                <th className="px-4 py-2 text-right font-medium">USDC</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Payer</th>
                <th className="px-4 py-2 font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-zinc-500">No payments match.</td></tr>
              )}
              {payments.map((p) => (
                <tr key={p.id} className="border-t border-zinc-100">
                  <td className="px-4 py-2 whitespace-nowrap text-zinc-500">{fmtDateIST(p.createdAt)}</td>
                  <td className="px-4 py-2">{p.merchantName}</td>
                  <td className="max-w-48 truncate px-4 py-2 text-zinc-600">
                    <a href={`/pay/${p.id}`} target="_blank" rel="noreferrer" className="hover:underline">{p.label ?? p.id}</a>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{p.amount}</td>
                  <td className="px-4 py-2"><StatusBadge status={p.expired ? "EXPIRED" : p.status} /></td>
                  <td className="px-4 py-2 font-mono text-xs">
                    {p.payer ? <a href={explorerUrl("account", p.payer, cluster)} target="_blank" rel="noreferrer" className="hover:underline">{short(p.payer)}</a> : "—"}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs">
                    {p.signature ? <a href={explorerUrl("tx", p.signature, cluster)} target="_blank" rel="noreferrer" className="text-violet-700 hover:underline">{short(p.signature, 6)}</a> : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {payments.length === 200 && <p className="px-4 py-2 text-xs text-zinc-500">Showing the latest 200. Filter or search to narrow down.</p>}
      </section>
    </main>
  );
}
