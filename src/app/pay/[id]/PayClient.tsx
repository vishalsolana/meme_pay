"use client";

import { useCallback, useEffect, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import type { publicPayment } from "@/lib/payments";

type Payment = ReturnType<typeof publicPayment>;
type Phase = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "error"; text: string } | { kind: "sent"; signature: string };

function base64ToBytes(b64: string) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** Starts on the client only: rendering Date.now() on the server would cause a hydration mismatch. */
function useCountdown(iso: string) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setLeft(new Date(iso).getTime() - Date.now());
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [iso]);
  if (left === null) return { expired: false, text: "" };
  const s = Math.max(0, Math.floor(left / 1000));
  return { expired: left <= 0, text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` };
}

export function PayClient({ initial, qrSvg }: { initial: Payment; qrSvg: string }) {
  const [payment, setPayment] = useState(initial);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();
  const countdown = useCountdown(payment.expiresAt);
  const final = payment.status !== "PENDING";

  // Poll status until paid or expired (also catches payments made by scanning the QR).
  useEffect(() => {
    if (payment.status === "PAID") return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/payments/${payment.id}`, { cache: "no-store" });
        if (res.ok && !stop) setPayment((await res.json()).payment);
      } catch {
        /* retry next tick */
      }
    };
    const t = setInterval(tick, 2500);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [payment.id, payment.status]);

  const pay = useCallback(async () => {
    if (!publicKey) return;
    try {
      setPhase({ kind: "busy", text: "Preparing transaction…" });
      const res = await fetch(`/api/tx/${payment.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey.toBase58() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message ?? "Could not prepare the transaction.");
      const tx = VersionedTransaction.deserialize(base64ToBytes(body.transaction));
      setPhase({ kind: "busy", text: "Approve in your wallet…" });
      const signature = await sendTransaction(tx, connection);
      setPhase({ kind: "sent", signature });
    } catch (e) {
      setPhase({ kind: "error", text: (e as Error).message || "Payment was not sent." });
    }
  }, [publicKey, payment.id, sendTransaction, connection]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 p-5">
      <header className="flex items-center gap-3">
        <img src="/icon.svg" alt="" className="h-9 w-9" />
        <span className="text-lg font-semibold">Meme Pay</span>
      </header>

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200">
        <p className="text-sm text-zinc-500">Pay to</p>
        <p className="text-xl font-semibold">{payment.merchant.name}</p>
        {payment.label && <p className="text-sm text-zinc-600">{payment.label}</p>}
        <p className="mt-4 text-4xl font-bold tracking-tight">
          {payment.amountUsdc} <span className="text-xl font-semibold text-zinc-500">USDC</span>
        </p>
        <StatusLine status={payment.status} countdown={countdown} />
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
      ) : final || countdown.expired ? (
        <section className="rounded-2xl bg-zinc-100 p-6 text-center text-zinc-600">This payment request has expired. Ask the merchant for a new one.</section>
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200">
            <p className="text-sm font-medium text-zinc-700">Pay from this device</p>
            <WalletMultiButton style={{ width: "100%", justifyContent: "center", borderRadius: 12, background: connected ? "#3f3f46" : "#7c3aed" }} />
            {connected && (
              <button
                onClick={pay}
                disabled={phase.kind === "busy" || phase.kind === "sent"}
                className="h-12 rounded-xl bg-violet-600 font-semibold text-white disabled:opacity-50"
              >
                {phase.kind === "busy" ? phase.text : `Pay ${payment.amountUsdc} USDC`}
              </button>
            )}
            {phase.kind === "error" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{phase.text}</p>}
            {phase.kind === "sent" && <p className="rounded-lg bg-violet-50 p-3 text-sm text-violet-800">Sent. Waiting for confirmation…</p>}
          </section>

          <section className="flex flex-col items-center gap-2 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200">
            <p className="text-sm font-medium text-zinc-700">Or scan with Phantom / Solflare</p>
            <div className="w-56" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          </section>
        </>
      )}
    </main>
  );
}

function StatusLine({ status, countdown }: { status: Payment["status"]; countdown: { expired: boolean; text: string } }) {
  if (status === "PAID") return <p className="mt-2 text-sm font-medium text-emerald-700">Paid</p>;
  if (status === "EXPIRED" || countdown.expired) return <p className="mt-2 text-sm font-medium text-zinc-500">Expired</p>;
  return (
    <p className="mt-2 text-sm text-amber-700">
      Waiting for payment{countdown.text && ` · expires in ${countdown.text}`}
    </p>
  );
}
