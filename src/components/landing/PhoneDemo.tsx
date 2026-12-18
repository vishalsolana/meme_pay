"use client";

import { useEffect, useState } from "react";

/** Illustration only: a looping, made-up checkout showing how a payment feels. No real data. */
const TOKENS = [
  { sym: "BONK", color: "from-orange-400 to-amber-500", pay: "≈ 263,410" },
  { sym: "WIF", color: "from-pink-400 to-rose-500", pay: "≈ 2.91" },
  { sym: "SOL", color: "from-violet-500 to-fuchsia-500", pay: "≈ 0.0331" },
  { sym: "PUMP", color: "from-emerald-400 to-teal-500", pay: "≈ 18,204" },
];

type Phase = "pick" | "swap" | "done";

export function PhoneDemo() {
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<Phase>("pick");

  useEffect(() => {
    const next: Record<Phase, [Phase, number]> = { pick: ["swap", 2200], swap: ["done", 1600], done: ["pick", 2400] };
    const [to, ms] = next[phase];
    const t = setTimeout(() => {
      if (to === "pick") setI((n) => (n + 1) % TOKENS.length);
      setPhase(to);
    }, ms);
    return () => clearTimeout(t);
  }, [phase]);

  const tok = TOKENS[i];
  return (
    <div className="mp-float relative mx-auto w-[290px]" aria-hidden>
      <div className="absolute -inset-10 rounded-full bg-violet-600/40 blur-3xl mp-glow" />
      <div className="relative rounded-[2.6rem] border border-white/15 bg-zinc-950 p-3 shadow-2xl shadow-violet-900/50">
        <div className="mx-auto mb-2 h-5 w-24 rounded-full bg-black" />
        <div className="min-h-[470px] rounded-[2rem] bg-zinc-50 p-4 text-zinc-900">
          <div className="text-xs text-zinc-500">Pay to</div>
          <div className="font-semibold">Joe's Coffee</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">
            5.00 <span className="text-base font-medium text-zinc-500">USDC</span>
          </div>

          {phase !== "done" ? (
            <>
              <div className="mt-4 text-xs font-medium text-zinc-500">Pay with any token</div>
              <ul className="mt-2 space-y-2">
                {TOKENS.map((t, n) => (
                  <li
                    key={t.sym}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2 transition-colors duration-300 ${
                      n === i ? "border-violet-500 bg-violet-50" : "border-zinc-200 bg-white"
                    }`}
                  >
                    <span className={`grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br ${t.color} text-[10px] font-bold text-white`}>
                      {t.sym.slice(0, 2)}
                    </span>
                    <span className="flex-1 text-sm font-medium">{t.sym}</span>
                    <span className="text-xs tabular-nums text-zinc-600">{t.pay}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex h-11 items-center justify-center gap-2 rounded-xl bg-violet-600 text-sm font-semibold text-white">
                {phase === "swap" ? (
                  <>
                    <span className="mp-spin h-4 w-4 rounded-full border-2 border-white/40 border-t-white" />
                    Swapping {tok.sym} → USDC
                  </>
                ) : (
                  <>Pay with {tok.sym}</>
                )}
              </div>
            </>
          ) : (
            <div className="mt-10 flex flex-col items-center text-center">
              <div className="mp-pop grid h-20 w-20 place-items-center rounded-full bg-emerald-500 text-4xl text-white shadow-lg shadow-emerald-500/40">✓</div>
              <div className="mt-4 text-lg font-semibold">Paid with {tok.sym}</div>
              <div className="mt-1 text-sm text-zinc-500">Merchant received</div>
              <div className="text-2xl font-bold tabular-nums text-emerald-600">exactly 5.00 USDC</div>
              <div className="mt-4 rounded-full bg-zinc-200 px-3 py-1 text-[11px] text-zinc-600">1 transaction · ~1 second</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
