"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { explorerUrl, fmtDate, short } from "@/components/ui";

interface Merchant { id: string; name: string; wallet: string }
interface Session { wallet: string; shops: Merchant[] }
interface Summary {
  merchant: Merchant;
  stats: { paidCount: number; paidVolume: string; paid24hCount: number; paid24hVolume: string; pending: number };
}
interface Payment {
  id: string;
  status: "PENDING" | "PAID" | "EXPIRED";
  amountUsdc: string;
  label: string | null;
  signature: string | null;
  payer: string | null;
  paidAt: string | null;
  expiresAt: string;
  createdAt: string;
  payUrl: string;
  phantomUrl: string;
}
type View = "PAID" | "PENDING" | "EXPIRED";

/** Same-origin API call; the wallet session cookie is sent automatically. */
async function api<T>(path: string, merchantId?: string | null, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(merchantId ? { "x-merchant-id": merchantId } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message ?? `Request failed (${res.status})`), { status: res.status });
  return body as T;
}

const SHOP_STORAGE = "memepay.shop";
const card = "rounded-3xl border border-zinc-200/80 bg-white shadow-sm";
const primary =
  "rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-5 py-3 font-semibold text-white shadow-lg shadow-violet-600/25 transition hover:brightness-110 disabled:opacity-50 disabled:shadow-none";
const ghost = "rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50";

const viewOf = (p: Payment): View => (p.status === "PENDING" && new Date(p.expiresAt) < new Date() ? "EXPIRED" : p.status);
const usd = (v: string) => `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (text: string, key = text) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      window.prompt("Copy this:", text);
      return;
    }
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };
  return { copied, copy };
}

// ---------- Shell ----------

export function MerchantPanel({ cluster }: { cluster: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [shopId, setShopId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { disconnect } = useWallet();

  const loadSession = useCallback(async () => {
    try {
      const s = await api<Session>("/api/merchant/session");
      setSession(s);
      setShopId((cur) => {
        const saved = cur ?? localStorage.getItem(SHOP_STORAGE);
        return s.shops.some((m) => m.id === saved) ? saved : (s.shops[0]?.id ?? null);
      });
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (shopId) localStorage.setItem(SHOP_STORAGE, shopId);
  }, [shopId]);

  const logout = useCallback(async () => {
    await fetch("/api/merchant/auth/logout", { method: "POST" }).catch(() => {});
    await disconnect().catch(() => {});
    setSession(null);
    setShopId(null);
  }, [disconnect]);

  return (
    <div className="min-h-dvh bg-zinc-50">
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <a href="/" className="flex items-center gap-2">
            <img src="/logo-192.png" alt="" className="h-8 w-8" />
            <span className="font-semibold">Meme Pay</span>
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700">Merchant</span>
          </a>
          {session && (
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1.5 font-mono text-xs text-zinc-600 sm:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {short(session.wallet, 4)}
              </span>
              <button onClick={logout} className={ghost}>Sign out</button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl p-4 sm:p-6">
        {session === undefined ? (
          <div className="mt-20 flex justify-center"><span className="mp-spin h-8 w-8 rounded-full border-2 border-violet-200 border-t-violet-600" /></div>
        ) : session === null ? (
          <SignIn onSignedIn={loadSession} />
        ) : session.shops.length === 0 || adding ? (
          <CreateShop
            wallet={session.wallet}
            first={session.shops.length === 0}
            onCancel={() => setAdding(false)}
            onCreated={async (id) => {
              setAdding(false);
              setShopId(id);
              await loadSession();
            }}
          />
        ) : (
          shopId && (
            <Dashboard
              key={shopId}
              shops={session.shops}
              shopId={shopId}
              onSwitch={setShopId}
              onAddShop={() => setAdding(true)}
              cluster={cluster}
              onLogout={logout}
            />
          )
        )}
      </main>
    </div>
  );
}

// ---------- Sign in ----------

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { publicKey, signMessage, connected, wallets } = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phantomLink, setPhantomLink] = useState<string | null>(null);

  useEffect(() => {
    setPhantomLink(`https://phantom.app/ul/browse/${encodeURIComponent(window.location.href)}?ref=${encodeURIComponent(window.location.origin)}`);
  }, []);
  const noWallet = !wallets.some((w) => w.readyState === "Installed");

  async function signIn() {
    if (!publicKey) return;
    if (!signMessage) return setError("This wallet can't sign messages. Try Phantom or Solflare.");
    setBusy(true);
    setError(null);
    try {
      const { nonce, message } = await api<{ nonce: string; message: string }>("/api/merchant/auth/challenge", null, {
        method: "POST",
        body: JSON.stringify({ wallet: publicKey.toBase58() }),
      });
      const sig = await signMessage(new TextEncoder().encode(message));
      let bin = "";
      for (const b of sig) bin += String.fromCharCode(b);
      await api("/api/merchant/auth/verify", null, { method: "POST", body: JSON.stringify({ nonce, signature: btoa(bin) }) });
      onSignedIn();
    } catch (e) {
      setError((e as Error).message || "Sign-in was cancelled.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${card} mx-auto mt-4 grid max-w-4xl overflow-hidden md:mt-10 md:grid-cols-2`}>
      <div className="relative overflow-hidden bg-zinc-950 p-8 text-white md:p-10">
        <div className="mp-glow absolute -top-20 -left-20 h-64 w-64 rounded-full bg-violet-600/40 blur-3xl" />
        <div className="mp-glow absolute -right-16 -bottom-16 h-56 w-56 rounded-full bg-fuchsia-600/30 blur-3xl [animation-delay:-3s]" />
        <div className="relative">
          <h1 className="text-3xl font-bold leading-tight">
            Get paid in <span className="text-emerald-400">USDC</span>.
            <br />
            They pay in <span className="bg-gradient-to-r from-amber-300 to-pink-400 bg-clip-text text-transparent">memes</span>.
          </h1>
          <ul className="mt-8 space-y-4 text-sm text-zinc-300">
            {[
              ["0%", "fees. You keep 100% of every sale"],
              ["$0", "gas for your customers. We pay it"],
              ["1 tap", "QR links, settled in seconds"],
            ].map(([k, v]) => (
              <li key={k} className="flex items-center gap-3">
                <span className="grid h-10 min-w-14 place-items-center rounded-xl bg-white/10 px-2 font-bold text-white">{k}</span>
                {v}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="flex flex-col justify-center gap-5 p-8 md:p-10">
        <div>
          <h2 className="text-xl font-semibold">Sign in with your wallet</h2>
          <p className="mt-1 text-sm text-zinc-500">
            No password, no key to remember. Use the wallet that should receive your USDC. New here? You&apos;ll name your shop next.
          </p>
        </div>
        <ol className="space-y-2 text-sm text-zinc-600">
          <li className="flex items-center gap-2">
            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${connected ? "bg-emerald-500 text-white" : "bg-zinc-200"}`}>{connected ? "✓" : "1"}</span>
            Connect Phantom or Solflare
          </li>
          <li className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-zinc-200 text-xs font-bold">2</span>
            Sign a message (free, moves no funds)
          </li>
        </ol>
        <div className="flex flex-col gap-3">
          {!connected ? (
            <WalletMultiButton style={{ height: 52, borderRadius: 16, width: "100%", justifyContent: "center", background: "#18181b", fontSize: 16 }} />
          ) : (
            <>
              <button onClick={signIn} disabled={busy} className={`${primary} w-full`}>
                {busy ? "Check your wallet…" : "Sign in"}
              </button>
              <p className="text-center font-mono text-xs text-zinc-400">{publicKey && short(publicKey.toBase58(), 6)}</p>
            </>
          )}
        </div>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {noWallet && phantomLink && (
          <p className="rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
            On a phone? <a href={phantomLink} className="font-semibold underline">Open this page in Phantom</a> to connect.
          </p>
        )}
      </div>
    </div>
  );
}

// ---------- Create shop ----------

function CreateShop({ wallet, first, onCreated, onCancel }: { wallet: string; first: boolean; onCreated: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ merchant: Merchant }>("/api/merchants", null, { method: "POST", body: JSON.stringify({ name }) });
      onCreated(r.merchant.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={`${card} mx-auto mt-4 max-w-md space-y-5 p-8 md:mt-10`}>
      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-2xl text-white shadow-lg shadow-violet-600/30">🏪</div>
      <div>
        <h1 className="text-2xl font-bold">{first ? "Name your shop" : "Add another shop"}</h1>
        <p className="mt-1 text-sm text-zinc-500">Customers see this name when they pay.</p>
      </div>
      <input
        id="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={80}
        placeholder="e.g. Joe's Coffee"
        autoFocus
        className="w-full rounded-2xl border border-zinc-300 px-4 py-3 text-lg outline-none focus:border-violet-500 focus:ring-4 focus:ring-violet-100"
      />
      <div className="rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-600">
        Payments arrive as USDC in <span className="font-mono font-medium text-zinc-900">{short(wallet, 6)}</span>, the wallet you signed in with.
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        {!first && <button type="button" onClick={onCancel} className={`${ghost} px-5`}>Cancel</button>}
        <button disabled={busy || !name.trim()} className={`${primary} flex-1`}>{busy ? "Creating…" : "Create shop"}</button>
      </div>
    </form>
  );
}

// ---------- Dashboard ----------

function Dashboard({
  shops,
  shopId,
  onSwitch,
  onAddShop,
  cluster,
  onLogout,
}: {
  shops: Merchant[];
  shopId: string;
  onSwitch: (id: string) => void;
  onAddShop: () => void;
  cluster: string;
  onLogout: () => void;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [shown, setShown] = useState<Payment | null>(null);
  const [filter, setFilter] = useState<View | "ALL">("ALL");
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api<Summary>("/api/merchants/me", shopId), api<{ payments: Payment[] }>("/api/payments", shopId)]);
      setSummary(s);
      setPayments(p.payments);
      setShown((cur) => (cur ? (p.payments.find((x) => x.id === cur.id) ?? cur) : cur));
      setError(null);
    } catch (e) {
      if ((e as { status?: number }).status === 401) return onLogout();
      setError((e as Error).message);
    }
  }, [shopId, onLogout]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  if (!summary) {
    return error ? <p className="text-red-600">{error}</p> : <div className="mt-20 flex justify-center"><span className="mp-spin h-8 w-8 rounded-full border-2 border-violet-200 border-t-violet-600" /></div>;
  }
  const s = summary.stats;
  const list = (payments ?? []).filter((p) => filter === "ALL" || viewOf(p) === filter);

  return (
    <div className="space-y-5">
      {/* Shop bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-lg font-bold text-white">
            {summary.merchant.name.slice(0, 1).toUpperCase()}
          </div>
          <div>
            {shops.length > 1 ? (
              <select
                value={shopId}
                onChange={(e) => onSwitch(e.target.value)}
                aria-label="Shop"
                className="block rounded-lg bg-transparent pr-1 text-xl font-bold outline-none hover:bg-zinc-100"
              >
                {shops.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            ) : (
              <h1 className="text-xl font-bold">{summary.merchant.name}</h1>
            )}
            <button onClick={() => copy(summary.merchant.wallet, "wallet")} className="font-mono text-xs text-zinc-500 hover:text-zinc-800">
              {copied === "wallet" ? "Copied ✓" : `${short(summary.merchant.wallet, 6)} · copy`}
            </button>
          </div>
        </div>
        <button onClick={onAddShop} className={ghost}>+ Add shop</button>
      </div>

      {/* Balance hero */}
      <div className="relative overflow-hidden rounded-3xl bg-zinc-950 p-6 text-white shadow-xl sm:p-8">
        <div className="mp-glow absolute -top-24 right-0 h-64 w-64 rounded-full bg-violet-600/40 blur-3xl" />
        <div className="mp-glow absolute -bottom-24 left-10 h-56 w-56 rounded-full bg-emerald-500/20 blur-3xl [animation-delay:-4s]" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="text-sm text-zinc-400">Total received</div>
            <div className="mt-1 text-5xl font-bold tracking-tight tabular-nums">{usd(s.paidVolume)}</div>
            <div className="mt-2 text-sm text-zinc-400">
              USDC · {s.paidCount} payment{s.paidCount === 1 ? "" : "s"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white/10 px-4 py-3">
              <div className="text-xs text-zinc-400">Last 24 h</div>
              <div className="text-lg font-semibold tabular-nums">{usd(s.paid24hVolume)}</div>
            </div>
            <div className="rounded-2xl bg-white/10 px-4 py-3">
              <div className="text-xs text-zinc-400">Waiting</div>
              <div className="text-lg font-semibold tabular-nums">{s.pending} link{s.pending === 1 ? "" : "s"}</div>
            </div>
          </div>
        </div>
        <div className="relative mt-6 flex flex-wrap gap-2 text-xs">
          <span className="rounded-full bg-emerald-400/15 px-3 py-1 font-medium text-emerald-300">0% fees · you keep 100%</span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-zinc-300">Customers pay no gas</span>
        </div>
      </div>

      {/* Create + live link */}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <NewPayment shopId={shopId} onCreated={(p) => { setShown(p); load(); }} />
        {shown ? (
          <PaymentLink payment={shown} cluster={cluster} onClose={() => setShown(null)} />
        ) : (
          <div className={`${card} hidden flex-col items-center justify-center gap-3 border-dashed p-8 text-center text-zinc-400 lg:flex`}>
            <div className="grid h-16 w-16 place-items-center rounded-2xl bg-zinc-100 text-3xl">▦</div>
            <p className="max-w-xs text-sm">Your QR code and payment link appear here. Customers scan it with their phone camera.</p>
          </div>
        )}
      </div>

      {/* Payments */}
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4">
          <h2 className="text-lg font-semibold">Payments</h2>
          <div className="flex gap-1 rounded-xl bg-zinc-100 p-1 text-sm">
            {(["ALL", "PAID", "PENDING", "EXPIRED"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-lg px-3 py-1 ${filter === f ? "bg-white font-medium shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}
              >
                {f === "ALL" ? "All" : f.charAt(0) + f.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="px-5 pt-3 text-sm text-red-600">{error}</p>}
        {list.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-zinc-500">
            {payments?.length ? "Nothing here." : "No payments yet. Create your first link above."}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {list.map((p) => {
              const v = viewOf(p);
              return (
                <li key={p.id}>
                  <button onClick={() => setShown(p)} className="flex w-full items-center gap-4 px-5 py-3.5 text-left transition hover:bg-zinc-50">
                    <span
                      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold ${
                        v === "PAID" ? "bg-emerald-100 text-emerald-700" : v === "PENDING" ? "bg-amber-100 text-amber-700" : "bg-zinc-100 text-zinc-400"
                      }`}
                    >
                      {v === "PAID" ? "✓" : v === "PENDING" ? "…" : "–"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.label ?? "Payment"}</div>
                      <div className="text-xs text-zinc-500">
                        {v === "PAID" ? `Paid ${ago(p.paidAt!)}${p.payer ? ` · from ${short(p.payer)}` : ""}` : v === "PENDING" ? `Waiting · created ${ago(p.createdAt)}` : `Expired · ${ago(p.createdAt)}`}
                      </div>
                    </div>
                    <div className={`text-right font-semibold tabular-nums ${v === "PAID" ? "text-emerald-600" : v === "EXPIRED" ? "text-zinc-400" : ""}`}>
                      {v === "PAID" ? "+" : ""}
                      {p.amountUsdc} <span className="text-xs font-normal text-zinc-400">USDC</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------- New payment ----------

const QUICK = ["1", "5", "10", "25", "50"];

function NewPayment({ shopId, onCreated }: { shopId: string; onCreated: (p: Payment) => void }) {
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ payment: Payment }>("/api/payments", shopId, {
        method: "POST",
        body: JSON.stringify({ amount: amount.trim(), label: label.trim() || undefined }),
      });
      setAmount("");
      setLabel("");
      onCreated(r.payment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={`${card} flex flex-col gap-4 p-6`}>
      <h2 className="text-lg font-semibold">New payment link</h2>
      <label htmlFor="amount" className="flex items-center gap-1 rounded-2xl border border-zinc-300 px-4 py-2 focus-within:border-violet-500 focus-within:ring-4 focus-within:ring-violet-100">
        <span className="text-4xl font-bold text-zinc-300">$</span>
        <input
          id="amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="0.00"
          className="w-full bg-transparent text-4xl font-bold tabular-nums outline-none placeholder:text-zinc-200"
          aria-label="Amount in USD"
        />
        <span className="text-sm font-medium text-zinc-400">USD</span>
      </label>
      <div className="flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => setAmount(q)}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${amount === q ? "border-violet-500 bg-violet-50 text-violet-700" : "border-zinc-200 hover:bg-zinc-50"}`}
          >
            ${q}
          </button>
        ))}
      </div>
      <input
        id="label"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        maxLength={100}
        placeholder="What for? (optional) e.g. Order #1042"
        className="w-full rounded-2xl border border-zinc-300 px-4 py-3 outline-none focus:border-violet-500 focus:ring-4 focus:ring-violet-100"
        aria-label="What for"
      />
      <p className="text-xs text-zinc-500">You receive exactly this amount in USDC, with 0% fees. The customer pays with any token they hold.</p>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button disabled={busy || !amount} className={`${primary} mt-auto w-full`}>{busy ? "Creating…" : "Create payment link"}</button>
    </form>
  );
}

// ---------- Link / QR ----------

function PaymentLink({ payment, cluster, onClose }: { payment: Payment; cluster: string; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const { copied, copy } = useCopy();
  useEffect(() => {
    QRCode.toString(payment.phantomUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then(setQr);
    setCanShare(typeof navigator.share === "function");
  }, [payment.phantomUrl]);

  const v = viewOf(payment);
  return (
    <section className={`${card} relative p-6 ${v === "PAID" ? "ring-2 ring-emerald-400" : v === "PENDING" ? "ring-2 ring-violet-300" : ""}`}>
      <button onClick={onClose} aria-label="Close" className="absolute top-4 right-4 grid h-8 w-8 place-items-center rounded-full text-zinc-400 hover:bg-zinc-100">
        ✕
      </button>
      <div className="text-sm text-zinc-500">{payment.label ?? "Payment"}</div>
      <div className="text-3xl font-bold tabular-nums">
        {payment.amountUsdc} <span className="text-base font-medium text-zinc-400">USDC</span>
      </div>

      {v === "PAID" ? (
        <div className="mt-6 flex flex-col items-center gap-2 text-center">
          <div className="mp-pop grid h-20 w-20 place-items-center rounded-full bg-emerald-500 text-4xl text-white shadow-lg shadow-emerald-500/40">✓</div>
          <div className="mt-2 text-lg font-semibold text-emerald-700">Paid {payment.paidAt && ago(payment.paidAt)}</div>
          {payment.payer && (
            <p className="text-sm text-zinc-500">
              from{" "}
              <a className="font-mono hover:underline" href={explorerUrl("account", payment.payer, cluster)} target="_blank" rel="noreferrer">
                {short(payment.payer, 6)}
              </a>
            </p>
          )}
          {payment.signature && (
            <a className="mt-1 text-sm font-medium text-violet-700 hover:underline" href={explorerUrl("tx", payment.signature, cluster)} target="_blank" rel="noreferrer">
              View transaction ↗
            </a>
          )}
        </div>
      ) : v === "EXPIRED" ? (
        <p className="mt-6 rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-500">This link expired. Create a new one.</p>
      ) : (
        <>
          <div className="mt-2 flex items-center gap-2 text-sm text-violet-700">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-violet-500" />
            </span>
            Waiting for payment · updates by itself
          </div>
          <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row sm:items-start">
            {qr && <div className="w-48 shrink-0 rounded-2xl border border-zinc-200 bg-white p-3" dangerouslySetInnerHTML={{ __html: qr }} />}
            <div className="w-full min-w-0 space-y-3">
              <p className="text-sm text-zinc-600">Customer scans with their phone camera (opens in Phantom), or send them the link.</p>
              <button onClick={() => copy(payment.payUrl, "link")} className="block w-full truncate rounded-xl bg-zinc-100 px-3 py-2 text-left font-mono text-xs text-zinc-700 hover:bg-zinc-200">
                {payment.payUrl}
              </button>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => copy(payment.payUrl, "link")} className={ghost}>{copied === "link" ? "Copied ✓" : "Copy link"}</button>
                {canShare && (
                  <button onClick={() => navigator.share({ title: "Pay with Meme Pay", url: payment.payUrl }).catch(() => {})} className={ghost}>
                    Share
                  </button>
                )}
                <a href={payment.payUrl} target="_blank" rel="noreferrer" className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700">
                  Open checkout ↗
                </a>
              </div>
              <p className="text-xs text-zinc-400">Expires {fmtDate(payment.expiresAt)}</p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
