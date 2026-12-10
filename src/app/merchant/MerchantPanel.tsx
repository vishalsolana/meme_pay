"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { explorerUrl, fmtDate, short, Stat, StatusBadge } from "@/components/ui";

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

const input = "w-full rounded-xl border border-zinc-300 px-3 py-2 outline-none focus:border-violet-500";
const primary = "rounded-xl bg-violet-600 px-4 py-2.5 font-medium text-white disabled:opacity-50";
const SHOP_STORAGE = "memepay.shop";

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
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <header className="flex items-center gap-2">
        <a href="/" className="flex items-center gap-2">
          <img src="/icon.svg" alt="" className="h-8 w-8" />
          <span className="text-xl font-semibold">Meme Pay</span>
        </a>
        <span className="text-zinc-400">·</span>
        <span className="text-zinc-600">Merchant</span>
      </header>

      {session === undefined ? null : session === null ? (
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
          onLogout={logout}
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
  );
}

// ---------- Not signed in ----------

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { publicKey, signMessage, connected, wallets } = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phantomLink, setPhantomLink] = useState<string | null>(null);

  useEffect(() => {
    const url = window.location.href;
    setPhantomLink(`https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(window.location.origin)}`);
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
    <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6">
      <div>
        <h1 className="text-lg font-semibold">Sign in with your wallet</h1>
        <p className="mt-1 text-sm text-zinc-600">
          Your wallet is your login: no password or key to remember. Use the wallet that should receive your USDC.
          New here? Connect and sign, then name your shop.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <WalletMultiButton style={{ height: 44, borderRadius: 12, background: "#18181b" }} />
        {connected && (
          <button onClick={signIn} disabled={busy} className={primary}>
            {busy ? "Check your wallet…" : "Sign in"}
          </button>
        )}
      </div>
      {connected && (
        <p className="text-xs text-zinc-500">
          You&apos;ll be asked to sign a short message. Signing moves no funds and costs no fee.
        </p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {noWallet && phantomLink && (
        <p className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-600">
          On a phone? <a href={phantomLink} className="font-medium text-violet-700 underline">Open this page in Phantom</a> to connect.
        </p>
      )}
    </div>
  );
}

function CreateShop({
  wallet,
  first,
  onCreated,
  onCancel,
  onLogout,
}: {
  wallet: string;
  first: boolean;
  onCreated: (id: string) => void;
  onCancel: () => void;
  onLogout: () => void;
}) {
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
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-6">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-lg font-semibold">{first ? "Create your shop" : "Add another shop"}</h1>
        <button type="button" onClick={first ? onLogout : onCancel} className="text-sm text-zinc-500 hover:text-zinc-800">
          {first ? "Sign out" : "Cancel"}
        </button>
      </div>
      <div>
        <label htmlFor="name" className="mb-1 block text-sm text-zinc-600">Shop name</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={input} placeholder="Chai Point" autoFocus />
      </div>
      <p className="text-sm text-zinc-600">
        Payments go to your signed-in wallet <span className="font-mono">{short(wallet, 6)}</span> as USDC.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || !name.trim()} className={`${primary} w-full`}>{busy ? "Creating…" : "Create shop"}</button>
    </form>
  );
}

// ---------- Logged in ----------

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
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        api<Summary>("/api/merchants/me", shopId),
        api<{ payments: Payment[] }>("/api/payments", shopId),
      ]);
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

  if (!summary) return <p className="text-zinc-500">{error ?? "Loading…"}</p>;
  const s = summary.stats;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          {shops.length > 1 ? (
            <select
              value={shopId}
              onChange={(e) => onSwitch(e.target.value)}
              aria-label="Shop"
              className="block rounded-lg border border-zinc-300 bg-white px-2 py-1 text-lg font-semibold"
            >
              {shops.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          ) : (
            <div className="text-lg font-semibold">{summary.merchant.name}</div>
          )}
          <a href={explorerUrl("account", summary.merchant.wallet, cluster)} target="_blank" rel="noreferrer" className="font-mono text-xs text-zinc-500 hover:underline">
            {short(summary.merchant.wallet, 6)}
          </a>
        </div>
        <div className="flex gap-2">
          <button onClick={onAddShop} className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm hover:bg-zinc-50">+ Shop</button>
          <button onClick={onLogout} className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm hover:bg-zinc-50">Sign out</button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Received (all time)" value={`$${s.paidVolume}`} sub={`${s.paidCount} payments`} />
        <Stat label="Last 24 h" value={`$${s.paid24hVolume}`} sub={`${s.paid24hCount} payments`} />
        <Stat label="Waiting" value={s.pending} sub="open links" />
      </div>

      <NewPayment shopId={shopId} onCreated={(p) => { setShown(p); load(); }} />

      {shown && <PaymentLink payment={shown} cluster={cluster} onClose={() => setShown(null)} />}

      <section className="rounded-2xl border border-zinc-200 bg-white">
        <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">Payments</h2>
        {error && <p className="px-4 pt-2 text-sm text-red-600">{error}</p>}
        {payments?.length === 0 && <p className="px-4 py-6 text-center text-sm text-zinc-500">No payments yet. Create your first link above.</p>}
        <ul>
          {payments?.map((p) => (
            <li key={p.id} className="border-t border-zinc-100 first:border-t-0">
              <button onClick={() => setShown(p)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-zinc-50">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.label ?? "Payment"}</div>
                  <div className="text-xs text-zinc-500">{fmtDate(p.paidAt ?? p.createdAt)}</div>
                </div>
                <div className="text-right">
                  <div className="font-medium tabular-nums">{p.amountUsdc} USDC</div>
                  <StatusBadge status={p.status === "PENDING" && new Date(p.expiresAt) < new Date() ? "EXPIRED" : p.status} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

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
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4">
      <h2 className="font-semibold">New payment link</h2>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="sm:w-40">
          <label htmlFor="amount" className="mb-1 block text-sm text-zinc-600">Amount (USD)</label>
          <input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} className={`${input} tabular-nums`} placeholder="5.00" />
        </div>
        <div className="flex-1">
          <label htmlFor="label" className="mb-1 block text-sm text-zinc-600">What for (optional)</label>
          <input id="label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} className={input} placeholder="Order #1042" />
        </div>
      </div>
      <p className="text-xs text-zinc-500">You receive exactly this amount in USDC. The customer can pay with any token they hold.</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || !amount} className={`${primary} w-full`}>{busy ? "Creating…" : "Create link"}</button>
    </form>
  );
}

function PaymentLink({ payment, cluster, onClose }: { payment: Payment; cluster: string; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toString(payment.phantomUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then(setQr);
  }, [payment.phantomUrl]);

  const expired = payment.status === "PENDING" && new Date(payment.expiresAt) < new Date();
  return (
    <section className="rounded-2xl border border-violet-200 bg-white p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-sm text-zinc-500">{payment.label ?? "Payment"}</div>
          <div className="text-2xl font-semibold tabular-nums">{payment.amountUsdc} USDC</div>
          <div className="mt-1"><StatusBadge status={expired ? "EXPIRED" : payment.status} /></div>
        </div>
        <button onClick={onClose} aria-label="Close" className="rounded-lg px-2 py-1 text-zinc-500 hover:bg-zinc-100">✕</button>
      </div>

      {payment.status === "PAID" ? (
        <div className="mt-3 space-y-1 text-sm">
          <p className="text-emerald-700">Paid {fmtDate(payment.paidAt)}</p>
          {payment.payer && <p>From <a className="font-mono hover:underline" href={explorerUrl("account", payment.payer, cluster)} target="_blank" rel="noreferrer">{short(payment.payer, 6)}</a></p>}
          {payment.signature && <p><a className="text-violet-700 hover:underline" href={explorerUrl("tx", payment.signature, cluster)} target="_blank" rel="noreferrer">View transaction ↗</a></p>}
        </div>
      ) : expired || payment.status === "EXPIRED" ? (
        <p className="mt-3 text-sm text-zinc-500">This link expired. Create a new one.</p>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          {qr && <div className="w-44 shrink-0 rounded-xl border border-zinc-200 p-2" dangerouslySetInnerHTML={{ __html: qr }} />}
          <div className="w-full min-w-0 space-y-2 text-sm">
            <p className="text-zinc-600">Customer scans with their phone camera (opens in Phantom), or send them the link.</p>
            <div className="truncate rounded-lg bg-zinc-100 px-3 py-2 font-mono text-xs">{payment.payUrl}</div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(payment.payUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-50"
              >
                {copied ? "Copied ✓" : "Copy link"}
              </button>
              <a href={payment.payUrl} target="_blank" rel="noreferrer" className="rounded-lg bg-violet-600 px-3 py-1.5 font-medium text-white">
                Open checkout screen ↗
              </a>
            </div>
            <p className="text-xs text-zinc-500">Expires {fmtDate(payment.expiresAt)}. This updates by itself when paid.</p>
          </div>
        </div>
      )}
    </section>
  );
}
