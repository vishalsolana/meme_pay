"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { explorerUrl, fmtDate, short, Stat, StatusBadge } from "@/components/ui";

const KEY_STORAGE = "memepay.merchantKey";

interface Merchant { id: string; name: string; wallet: string }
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

async function api<T>(path: string, key: string | null, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message ?? `Request failed (${res.status})`), { status: res.status });
  return body as T;
}

const input = "w-full rounded-xl border border-zinc-300 px-3 py-2 outline-none focus:border-violet-500";
const primary = "rounded-xl bg-violet-600 px-4 py-2.5 font-medium text-white disabled:opacity-50";

export function MerchantPanel({ cluster }: { cluster: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setKey(localStorage.getItem(KEY_STORAGE));
    setReady(true);
  }, []);

  const login = (k: string) => {
    localStorage.setItem(KEY_STORAGE, k);
    setKey(k);
  };
  const logout = useCallback(() => {
    localStorage.removeItem(KEY_STORAGE);
    setKey(null);
  }, []);

  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <header className="flex items-center gap-2">
        <img src="/icon.svg" alt="" className="h-8 w-8" />
        <h1 className="text-xl font-semibold">Meme Pay</h1>
        <span className="text-zinc-400">·</span>
        <span className="text-zinc-600">Merchant</span>
      </header>
      {!ready ? null : key ? <Dashboard dashboardKey={key} cluster={cluster} onLogout={logout} /> : <Welcome onLogin={login} />}
    </main>
  );
}

// ---------- Not logged in ----------

function Welcome({ onLogin }: { onLogin: (key: string) => void }) {
  const [tab, setTab] = useState<"signup" | "login">("signup");
  const [newKey, setNewKey] = useState<string | null>(null);

  if (newKey) return <SaveKey dashboardKey={newKey} onDone={() => onLogin(newKey)} />;

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-5">
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 text-sm">
        {(["signup", "login"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-lg py-2 ${tab === t ? "bg-white font-medium shadow-sm" : "text-zinc-600"}`}>
            {t === "signup" ? "Create shop" : "Log in"}
          </button>
        ))}
      </div>
      {tab === "signup" ? <Signup onCreated={setNewKey} /> : <Login onLogin={onLogin} />}
    </div>
  );
}

function Signup({ onCreated }: { onCreated: (key: string) => void }) {
  const [name, setName] = useState("");
  const [wallet, setWallet] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ dashboardKey: string }>("/api/merchants", null, {
        method: "POST",
        body: JSON.stringify({ name, wallet: wallet.trim() }),
      });
      onCreated(r.dashboardKey);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label htmlFor="name" className="mb-1 block text-sm text-zinc-600">Shop name</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={input} placeholder="Chai Point" />
      </div>
      <div>
        <label htmlFor="wallet" className="mb-1 block text-sm text-zinc-600">Your Solana wallet address (receives USDC)</label>
        <input id="wallet" value={wallet} onChange={(e) => setWallet(e.target.value)} className={`${input} font-mono text-sm`} placeholder="e.g. 7xKX…" spellCheck={false} />
        <p className="mt-1 text-xs text-zinc-500">Public address only. Meme Pay never asks for a seed phrase or private key.</p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || !name.trim() || !wallet.trim()} className={`${primary} w-full`}>
        {busy ? "Creating…" : "Create shop"}
      </button>
    </form>
  );
}

function Login({ onLogin }: { onLogin: (key: string) => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/merchants/me", key.trim());
      onLogin(key.trim());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label htmlFor="key" className="mb-1 block text-sm text-zinc-600">Dashboard key</label>
        <input id="key" type="password" value={key} onChange={(e) => setKey(e.target.value)} className={`${input} font-mono text-sm`} placeholder="mp_…" autoComplete="off" />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || !key.trim()} className={`${primary} w-full`}>{busy ? "Checking…" : "Log in"}</button>
    </form>
  );
}

function SaveKey({ dashboardKey, onDone }: { dashboardKey: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-4 rounded-2xl border border-amber-300 bg-amber-50 p-5">
      <h2 className="text-lg font-semibold">Save your dashboard key</h2>
      <p className="text-sm text-zinc-700">
        This key is your login. It is shown <b>only once</b> and can&apos;t be recovered. Store it in a password manager.
        It can only create payment links to your wallet; it cannot move any money.
      </p>
      <div className="break-all rounded-xl border border-amber-200 bg-white p-3 font-mono text-sm">{dashboardKey}</div>
      <div className="flex gap-2">
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(dashboardKey);
            setCopied(true);
          }}
          className="rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium"
        >
          {copied ? "Copied ✓" : "Copy key"}
        </button>
        <button onClick={onDone} className={`${primary} flex-1`}>I saved it, continue</button>
      </div>
    </div>
  );
}

// ---------- Logged in ----------

function Dashboard({ dashboardKey, cluster, onLogout }: { dashboardKey: string; cluster: string; onLogout: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [shown, setShown] = useState<Payment | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        api<Summary>("/api/merchants/me", dashboardKey),
        api<{ payments: Payment[] }>("/api/payments", dashboardKey),
      ]);
      setSummary(s);
      setPayments(p.payments);
      setShown((cur) => (cur ? (p.payments.find((x) => x.id === cur.id) ?? cur) : cur));
      setError(null);
    } catch (e) {
      if ((e as { status?: number }).status === 401) return onLogout();
      setError((e as Error).message);
    }
  }, [dashboardKey, onLogout]);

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
          <div className="text-lg font-semibold">{summary.merchant.name}</div>
          <a href={explorerUrl("account", summary.merchant.wallet, cluster)} target="_blank" rel="noreferrer" className="font-mono text-xs text-zinc-500 hover:underline">
            {short(summary.merchant.wallet, 6)}
          </a>
        </div>
        <button onClick={onLogout} className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm hover:bg-zinc-50">Log out</button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Received (all time)" value={`$${s.paidVolume}`} sub={`${s.paidCount} payments`} />
        <Stat label="Last 24 h" value={`$${s.paid24hVolume}`} sub={`${s.paid24hCount} payments`} />
        <Stat label="Waiting" value={s.pending} sub="open links" />
      </div>

      <NewPayment dashboardKey={dashboardKey} onCreated={(p) => { setShown(p); load(); }} />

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

function NewPayment({ dashboardKey, onCreated }: { dashboardKey: string; onCreated: (p: Payment) => void }) {
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ payment: Payment }>("/api/payments", dashboardKey, {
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
