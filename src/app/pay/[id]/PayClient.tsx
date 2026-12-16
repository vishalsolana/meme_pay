"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import type { publicPayment } from "@/lib/payments";
import type { PaymentOption } from "@/lib/paymentOptions";

type Payment = ReturnType<typeof publicPayment>;
type Phase = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "error"; text: string } | { kind: "sent"; signature: string };
type Options = { options: PaymentOption[]; quoteTtlSeconds: number; loadedAt: number; sponsored: boolean; setupFeeUsdc: string };

function base64ToBytes(b64: string) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** Starts on the client only: rendering Date.now() on the server would cause a hydration mismatch. */
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const fmtCountdown = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** "262755.46952" -> "262,755.47" for display. */
function prettyAmount(v?: string) {
  if (!v) return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return n.toPrecision(4).replace(/\.?0+$/, "");
}

export function PayClient({ initial, phantomQr, solanaPayQr }: { initial: Payment; phantomQr: string; solanaPayQr: string }) {
  const [payment, setPayment] = useState(initial);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [opts, setOpts] = useState<Options | null>(null);
  const [optsError, setOptsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [qrMode, setQrMode] = useState<"camera" | "wallet">("camera");
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signTransaction, connected } = useWallet();
  const now = useNow();
  const expired = payment.status === "EXPIRED" || (now !== null && new Date(payment.expiresAt).getTime() <= now);
  const busy = phase.kind === "busy" || phase.kind === "sent";
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // Poll status until paid or expired (also catches payments made by scanning a QR).
  useEffect(() => {
    if (payment.status === "PAID") return;
    let stop = false;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/payments/${payment.id}`, { cache: "no-store" });
        if (res.ok && !stop) setPayment((await res.json()).payment);
      } catch {
        /* retry next tick */
      }
    }, 2500);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [payment.id, payment.status]);

  // Load the wallet's tokens with live quotes; refresh when quotes go stale (30 s).
  const loadOptions = useCallback(async () => {
    if (!publicKey) return;
    try {
      setOptsError(null);
      const res = await fetch(`/api/pay/${payment.id}/options?account=${publicKey.toBase58()}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message ?? "Could not load your tokens.");
      setOpts({
        options: body.options,
        quoteTtlSeconds: body.quoteTtlSeconds,
        loadedAt: Date.now(),
        sponsored: !!body.sponsored,
        setupFeeUsdc: body.setupFeeUsdc ?? "0",
      });
      setSelected((cur) => {
        const ok = (body.options as PaymentOption[]).filter((o) => o.status === "ok");
        return ok.some((o) => o.mint === cur) ? cur : (ok[0]?.mint ?? null);
      });
    } catch (e) {
      setOptsError((e as Error).message);
    }
  }, [publicKey, payment.id]);

  useEffect(() => {
    setOpts(null);
    setSelected(null);
    if (connected) loadOptions();
  }, [connected, loadOptions]);

  const quoteAgeMs = opts && now !== null ? now - opts.loadedAt : 0;
  const quoteLeftMs = opts ? opts.quoteTtlSeconds * 1000 - quoteAgeMs : 0;
  useEffect(() => {
    if (opts && quoteLeftMs <= 0 && !busyRef.current && payment.status === "PENDING") loadOptions();
  }, [opts, quoteLeftMs, loadOptions, payment.status]);

  const choice = opts?.options.find((o) => o.mint === selected) ?? null;

  const pay = useCallback(async () => {
    if (!publicKey || !choice) return;
    try {
      setPhase({ kind: "busy", text: "Getting a fresh price…" });
      const res = await fetch(`/api/tx/${payment.id}?mint=${choice.mint}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey.toBase58() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message ?? "Could not prepare the transaction.");
      const tx = VersionedTransaction.deserialize(base64ToBytes(body.transaction));
      setPhase({ kind: "busy", text: "Approve in your wallet…" });
      let signature: string;
      if (signTransaction) {
        // The wallet only signs; our server broadcasts. Needed when Meme Pay pays the network fee
        // (the transaction then carries two signatures), and it uses our faster RPC either way.
        const signed = await signTransaction(tx);
        setPhase({ kind: "busy", text: "Sending…" });
        const sent = await fetch(`/api/tx/${payment.id}/submit`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ transaction: bytesToBase64(signed.serialize()) }),
        });
        const sentBody = await sent.json();
        if (!sent.ok) throw new Error(sentBody.message ?? "Could not send the transaction.");
        signature = sentBody.signature;
      } else {
        signature = await sendTransaction(tx, connection);
      }
      setPhase({ kind: "sent", signature });
    } catch (e) {
      setPhase({ kind: "error", text: (e as Error).message || "Payment was not sent." });
      loadOptions();
    }
  }, [publicKey, choice, payment.id, sendTransaction, signTransaction, connection, loadOptions]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4 pb-10">
      <header className="flex items-center gap-3 pt-1">
        <img src="/logo-192.png" alt="" className="h-9 w-9" />
        <span className="text-lg font-semibold">Meme Pay</span>
      </header>

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200">
        <p className="text-sm text-zinc-500">Pay to</p>
        <p className="text-xl font-semibold">{payment.merchant.name}</p>
        {payment.label && <p className="text-sm text-zinc-600">{payment.label}</p>}
        <p className="mt-4 text-4xl font-bold tracking-tight">
          {payment.amountUsdc} <span className="text-xl font-semibold text-zinc-500">USDC</span>
        </p>
        {payment.status === "PAID" ? (
          <p className="mt-2 text-sm font-medium text-emerald-700">Paid</p>
        ) : expired ? (
          <p className="mt-2 text-sm font-medium text-zinc-500">Expired</p>
        ) : (
          <p className="mt-2 text-sm text-amber-700">
            Waiting for payment{now !== null && ` · expires in ${fmtCountdown(new Date(payment.expiresAt).getTime() - now)}`}
          </p>
        )}
      </section>

      {payment.status === "PAID" ? (
        <section className="rounded-2xl bg-emerald-50 p-6 text-center ring-1 ring-emerald-200">
          <p className="text-5xl">✓</p>
          <p className="mt-2 text-xl font-semibold text-emerald-800">Payment received</p>
          {payment.signature && (
            <a className="mt-2 inline-block text-sm text-emerald-700 underline" href={`https://solscan.io/tx/${payment.signature}`} target="_blank" rel="noreferrer">
              View on Solscan
            </a>
          )}
        </section>
      ) : expired ? (
        <section className="rounded-2xl bg-zinc-100 p-6 text-center text-zinc-600">This payment request has expired. Ask the merchant for a new one.</section>
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-zinc-200">
            <div className="flex items-center justify-between">
              <p className="font-medium text-zinc-800">Pay with any token</p>
              {connected && opts && quoteLeftMs > 0 && <p className="text-xs text-zinc-400">prices refresh in {Math.ceil(quoteLeftMs / 1000)}s</p>}
            </div>
            <WalletMultiButton style={{ width: "100%", justifyContent: "center", borderRadius: 12, height: 44, background: connected ? "#3f3f46" : "#7c3aed" }} />

            {connected && !opts && !optsError && <p className="py-4 text-center text-sm text-zinc-500">Checking your tokens…</p>}
            {optsError && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {optsError}{" "}
                <button className="underline" onClick={loadOptions}>
                  Retry
                </button>
              </p>
            )}

            {opts && (
              <TokenList options={opts.options} selected={selected} onSelect={(m) => !busy && setSelected(m)} />
            )}

            {choice && (
              <div className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-700">
                <div className="flex justify-between">
                  <span>You pay</span>
                  <span className="font-medium">
                    ≈ {prettyAmount(choice.payAmount)} {choice.symbol}
                  </span>
                </div>
                {choice.mode !== "Transfer" && (
                  <div className="flex justify-between text-zinc-500">
                    <span>At most (1% slippage)</span>
                    <span>
                      {prettyAmount(choice.maxPayAmount)} {choice.symbol}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Merchant receives</span>
                  <span className="font-medium">exactly {payment.amountUsdc} USDC</span>
                </div>
                <div className="flex justify-between">
                  <span>Meme Pay fee</span>
                  <span className="font-medium text-emerald-600">0%</span>
                </div>
                <div className="flex justify-between">
                  <span>Network fee</span>
                  {opts?.sponsored ? (
                    <span className="font-medium text-emerald-600">Free · paid by Meme Pay</span>
                  ) : (
                    <span className="text-zinc-500">a little SOL</span>
                  )}
                </div>
                {opts?.sponsored && Number(opts.setupFeeUsdc) > 0 && (
                  <p className="mt-1 text-xs text-zinc-500">
                    Includes a one-time {opts.setupFeeUsdc} USDC deposit for a new USDC account (first payment only).
                  </p>
                )}
                {choice.mode === "ExactIn" && <p className="mt-1 text-xs text-zinc-500">Any extra USDC from the swap stays in your wallet.</p>}
                {choice.route && choice.mode !== "Transfer" && <p className="mt-1 text-xs text-zinc-400">Route: {choice.route}</p>}
              </div>
            )}

            {connected && opts && (
              <button
                onClick={pay}
                disabled={!choice || busy}
                className="h-12 rounded-xl bg-violet-600 font-semibold text-white disabled:opacity-50"
              >
                {phase.kind === "busy" ? phase.text : choice ? `Pay with ${choice.symbol}` : "No token can pay this"}
              </button>
            )}
            {phase.kind === "error" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{phase.text}</p>}
            {phase.kind === "sent" && <p className="rounded-lg bg-violet-50 p-3 text-sm text-violet-800">Sent. Waiting for confirmation…</p>}
          </section>

          <section className="flex flex-col items-center gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-zinc-200">
            <div className="grid w-full grid-cols-2 rounded-xl bg-zinc-100 p-1 text-sm">
              {(["camera", "wallet"] as const).map((m) => (
                <button key={m} onClick={() => setQrMode(m)} className={`rounded-lg py-2 ${qrMode === m ? "bg-white font-medium shadow-sm" : "text-zinc-500"}`}>
                  {m === "camera" ? "Phone camera" : "Wallet scanner"}
                </button>
              ))}
            </div>
            <div className="w-56" dangerouslySetInnerHTML={{ __html: qrMode === "camera" ? phantomQr : solanaPayQr }} />
            <p className="text-center text-xs text-zinc-500">
              {qrMode === "camera"
                ? "Scan with your phone camera: opens this page in Phantom, where you choose the token."
                : "Scan inside Phantom or Solflare (Solana Pay). Pays with USDC if you have enough, otherwise with your best token."}
            </p>
          </section>
        </>
      )}
    </main>
  );
}

const STATUS_TEXT: Record<string, string> = {
  insufficient: "Not enough",
  high_impact: "Liquidity too low",
  no_route: "Can't swap",
  too_small: "Too small",
  not_allowed: "Not accepted",
  not_checked: "Not checked",
};

function TokenList({ options, selected, onSelect }: { options: PaymentOption[]; selected: string | null; onSelect: (mint: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  if (options.length === 0) return <p className="py-3 text-center text-sm text-zinc-500">This wallet has no tokens.</p>;
  const ok = options.filter((o) => o.status === "ok");
  const rest = options.filter((o) => o.status !== "ok");
  const visibleRest = showAll ? rest : rest.slice(0, Math.max(0, 6 - ok.length));

  return (
    <ul className="flex flex-col gap-1.5">
      {ok.length === 0 && <li className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">None of your tokens can pay this amount.</li>}
      {[...ok, ...visibleRest].map((o) => {
        const usable = o.status === "ok";
        const active = o.mint === selected;
        return (
          <li key={o.mint}>
            <button
              disabled={!usable}
              onClick={() => onSelect(o.mint)}
              className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left ring-1 outline-none transition-colors ${
                active ? "bg-violet-50 ring-2 ring-violet-500" : usable ? "ring-zinc-200 hover:bg-zinc-50" : "opacity-50 ring-zinc-100"
              }`}
            >
              <TokenIcon icon={o.icon} symbol={o.symbol} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{o.symbol}</span>
                <span className="block truncate text-xs text-zinc-500">
                  {prettyAmount(o.balance)}
                  {o.usdValue != null && ` · $${o.usdValue < 1000 ? o.usdValue.toFixed(2) : Math.round(o.usdValue).toLocaleString("en-US")}`}
                </span>
              </span>
              <span className="text-right text-sm">
                {usable ? (
                  <span className="font-medium text-zinc-800">
                    ≈ {prettyAmount(o.payAmount)}
                    {active && <span className="ml-2 text-violet-600">✓</span>}
                  </span>
                ) : (
                  <span className="text-xs text-zinc-500">{o.message ?? STATUS_TEXT[o.status]}</span>
                )}
              </span>
            </button>
          </li>
        );
      })}
      {!showAll && rest.length > visibleRest.length && (
        <li>
          <button className="w-full py-1 text-center text-xs text-zinc-500 underline" onClick={() => setShowAll(true)}>
            Show {rest.length - visibleRest.length} more tokens that can't pay
          </button>
        </li>
      )}
    </ul>
  );
}

function TokenIcon({ icon, symbol }: { icon: string | null; symbol: string }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) {
    return <img src={icon} alt="" onError={() => setBroken(true)} className="h-8 w-8 shrink-0 rounded-full bg-zinc-100 object-cover" />;
  }
  return (
    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700">
      {symbol.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?"}
    </span>
  );
}
