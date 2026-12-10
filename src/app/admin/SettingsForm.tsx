"use client";

import { useState } from "react";
import type { SiteSettings } from "@/lib/settings";

const input = "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-violet-500";

export function SettingsForm({ initial }: { initial: SiteSettings }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof SiteSettings) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message ?? "Could not save.");
      setV(body.settings);
      setMsg({ ok: true, text: "Saved. The website shows it within a few seconds." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="rounded-2xl border border-zinc-200 bg-white p-4">
      <h2 className="font-semibold">Website settings</h2>
      <p className="text-xs text-zinc-500">Shown on the home page. Leave a field empty to hide it.</p>
      <div className="mt-3 grid gap-3 md:grid-cols-[1fr_2fr_0.7fr]">
        <div>
          <label htmlFor="tw" className="mb-1 block text-xs text-zinc-600">X (Twitter) link or @handle</label>
          <input id="tw" value={v.twitterUrl} onChange={set("twitterUrl")} placeholder="https://x.com/memepay" className={input} />
        </div>
        <div>
          <label htmlFor="ca" className="mb-1 block text-xs text-zinc-600">Token contract address (CA)</label>
          <input id="ca" value={v.tokenCa} onChange={set("tokenCa")} placeholder="Empty = shows “coming soon”" className={`${input} font-mono`} spellCheck={false} />
        </div>
        <div>
          <label htmlFor="sym" className="mb-1 block text-xs text-zinc-600">Ticker</label>
          <input id="sym" value={v.tokenSymbol} onChange={set("tokenSymbol")} placeholder="MEMEPAY" className={input} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button disabled={busy} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Saving…" : "Save"}
        </button>
        {v.tokenCa && (
          <a href={`https://pump.fun/coin/${v.tokenCa.trim()}`} target="_blank" rel="noreferrer" className="text-sm text-violet-700 hover:underline">
            Check on pump.fun ↗
          </a>
        )}
        {msg && <span className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
