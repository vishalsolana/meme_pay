import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { NATIVE_SOL_MINT, type ChainReader } from "./chain";
import { formatUnits, formatUsdc } from "./amount";
import { JupiterError, type JupiterClient, type TokenMeta } from "./jupiter";
import { MAX_ACCOUNTS_STEPS, planSwap, type PlanFailureReason } from "./tx/swapPlan";
import { getConfig } from "./config";

/** SOL kept aside for network fees and rent when paying with SOL itself. */
export const SOL_FEE_RESERVE_LAMPORTS = 10_000_000; // 0.01 SOL
/** How long a quote shown to the customer is considered fresh. The transaction is always re-quoted when built. */
export const QUOTE_TTL_SECONDS = 30;
/** Only quote tokens worth at least this multiple of the bill (by Jupiter's USD price). */
const MIN_VALUE_MULTIPLE = 1.01;
const QUOTE_CONCURRENCY = 3;

export interface SwapSettings {
  slippageBps: number;
  maxPriceImpact: number;
  denylist: Set<string>;
  maxTokensToQuote: number;
}

export function swapSettingsFromConfig(): SwapSettings {
  const c = getConfig();
  return {
    slippageBps: c.SLIPPAGE_BPS,
    maxPriceImpact: c.MAX_PRICE_IMPACT,
    denylist: c.TOKEN_DENYLIST,
    maxTokensToQuote: c.MAX_TOKENS_TO_QUOTE,
  };
}

export type OptionStatus = "ok" | "insufficient" | "no_route" | "high_impact" | "too_small" | "not_allowed" | "not_checked";

export interface PaymentOption {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  balance: string;
  usdValue: number | null;
  status: OptionStatus;
  /** Expected amount of this token the payment costs (ok only). */
  payAmount?: string;
  /** Worst case after slippage (ok only). */
  maxPayAmount?: string;
  priceImpact?: number;
  /** ExactOut: pays exactly what's needed. ExactIn: may leave a little USDC change in the wallet. */
  mode?: "ExactIn" | "ExactOut" | "Transfer";
  route?: string;
  message?: string;
}

const STATUS_FROM_PLAN: Record<PlanFailureReason, OptionStatus> = {
  NO_ROUTE: "no_route",
  INSUFFICIENT_BALANCE: "insufficient",
  PRICE_IMPACT_TOO_HIGH: "high_impact",
};

const STATUS_ORDER: OptionStatus[] = ["ok", "insufficient", "high_impact", "no_route", "too_small", "not_checked", "not_allowed"];

interface Candidate {
  mint: string;
  decimals: number;
  spendable: bigint;
  balance: bigint;
}

/**
 * Everything in the customer's wallet that could pay this bill, best first.
 * Quotes come from Jupiter (route + price impact). Tokens that fail a rule are still listed,
 * with the reason, so the page can show them greyed out.
 */
export async function getPaymentOptions(p: {
  payer: PublicKey;
  usdcMint: PublicKey;
  amount: bigint;
  chain: ChainReader;
  jupiter: JupiterClient;
  settings: SwapSettings;
  maxQuotes?: number;
  /** USDC added on top of the bill (account rent repaid to the gas wallet when sponsored). */
  extraUsdc?: bigint;
}): Promise<{ options: PaymentOption[]; quotedAt: string; quoteTtlSeconds: number }> {
  const usdc = p.usdcMint.toBase58();
  const total = p.amount + (p.extraUsdc ?? 0n);
  const payerUsdcAta = getAssociatedTokenAddressSync(p.usdcMint, p.payer, true);
  const [[lamports], [ataUsdc], tokens] = await Promise.all([
    p.chain.getLamports([p.payer]),
    p.chain.getTokenAmounts([payerUsdcAta]),
    p.chain.getWalletTokens(p.payer),
  ]);

  // Native SOL counts as "SOL"; a wrapped-SOL token account is ignored (Jupiter wraps native SOL itself).
  const candidates: Candidate[] = tokens.filter((t) => t.mint !== NATIVE_SOL_MINT).map((t) => ({ ...t, spendable: t.amount, balance: t.amount }));
  if (lamports > 0) {
    candidates.push({
      mint: NATIVE_SOL_MINT,
      decimals: 9,
      balance: BigInt(lamports),
      spendable: BigInt(Math.max(0, lamports - SOL_FEE_RESERVE_LAMPORTS)),
    });
  }

  let meta = new Map<string, TokenMeta>();
  try {
    // USDC and SOL first, so they always get a name and price.
    const priority = [usdc, NATIVE_SOL_MINT];
    meta = await p.jupiter.tokens([...priority, ...candidates.map((c) => c.mint).filter((m) => !priority.includes(m))]);
  } catch {
    /* names and prices are optional */
  }
  if (!meta.has(usdc)) meta.set(usdc, { symbol: "USDC", name: "USD Coin", icon: null, decimals: 6, usdPrice: 1 });

  const options: PaymentOption[] = candidates.map((c) => {
    const m = meta.get(c.mint);
    const usdValue = m?.usdPrice != null ? (Number(c.balance) / 10 ** c.decimals) * m.usdPrice : null;
    return {
      mint: c.mint,
      symbol: c.mint === NATIVE_SOL_MINT ? "SOL" : (m?.symbol ?? `${c.mint.slice(0, 4)}…${c.mint.slice(-4)}`),
      name: c.mint === NATIVE_SOL_MINT ? "Solana" : (m?.name ?? "Unknown token"),
      icon: m?.icon ?? null,
      balance: formatUnits(c.balance, c.decimals),
      usdValue,
      status: "not_checked" as OptionStatus,
    };
  });
  const byMint = new Map(options.map((o, i) => [o.mint, { o, c: candidates[i] }]));

  // USDC itself: no swap needed.
  const usdcEntry = byMint.get(usdc);
  if (usdcEntry) {
    const has = ataUsdc ?? usdcEntry.c.balance;
    Object.assign(usdcEntry.o, has >= total
      ? { status: "ok", payAmount: formatUsdc(total), maxPayAmount: formatUsdc(total), priceImpact: 0, mode: "Transfer", route: "Direct USDC transfer" }
      : { status: "insufficient", message: `Need ${formatUsdc(total)} USDC` });
  }

  // Decide which tokens are worth quoting.
  const neededUsd = Number(total) / 1e6;
  const toQuote: { o: PaymentOption; c: Candidate }[] = [];
  for (const entry of byMint.values()) {
    const { o } = entry;
    if (o.mint === usdc) continue;
    if (p.settings.denylist.has(o.mint)) {
      Object.assign(o, { status: "not_allowed", message: "Not accepted" });
    } else if (o.usdValue !== null && o.usdValue < neededUsd * MIN_VALUE_MULTIPLE) {
      Object.assign(o, { status: "too_small", message: `Worth about $${o.usdValue.toFixed(2)}` });
    } else {
      toQuote.push(entry);
    }
  }
  // Highest value first; unknown-price tokens last.
  toQuote.sort((a, b) => (b.o.usdValue ?? -1) - (a.o.usdValue ?? -1));
  const limit = p.maxQuotes ?? p.settings.maxTokensToQuote;
  for (const { o } of toQuote.slice(limit)) Object.assign(o, { message: "Not checked (too many tokens)" });

  const queue = toQuote.slice(0, limit);
  const worker = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { o, c } = entry;
      try {
        const r = await planSwap({
          inputMint: c.mint,
          usdcMint: usdc,
          needed: total,
          spendable: c.spendable,
          decimals: c.decimals,
          usdPrice: meta.get(c.mint)?.usdPrice ?? null,
          slippageBps: p.settings.slippageBps,
          maxPriceImpact: p.settings.maxPriceImpact,
          maxAccounts: MAX_ACCOUNTS_STEPS[0],
          jupiter: p.jupiter,
        });
        if (r.ok) {
          Object.assign(o, {
            status: "ok",
            payAmount: formatUnits(r.plan.expectedIn, c.decimals),
            maxPayAmount: formatUnits(r.plan.maxIn, c.decimals),
            priceImpact: r.plan.priceImpact,
            mode: r.plan.mode,
            route: [...new Set(r.plan.quote.routePlan.map((s) => s.swapInfo.label).filter(Boolean))].join(" → ") || "Jupiter",
          });
        } else {
          o.status = STATUS_FROM_PLAN[r.reason];
          o.message =
            r.reason === "INSUFFICIENT_BALANCE"
              ? `Need about ${r.requiredIn ? formatUnits(r.requiredIn, c.decimals) : "more"} ${o.symbol}`
              : r.reason === "PRICE_IMPACT_TOO_HIGH"
                ? "Liquidity too low"
                : "No swap route";
        }
      } catch (e) {
        o.message = e instanceof JupiterError ? "Swap service busy, retrying soon" : "Could not check";
      }
    }
  };
  await Promise.all(Array.from({ length: QUOTE_CONCURRENCY }, worker));

  const sorted = [...byMint.values()].map((e) => e.o).sort((a, b) => {
    const s = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
    if (s !== 0) return s;
    if (a.mint === usdc) return -1; // USDC first among equals: no swap needed
    if (b.mint === usdc) return 1;
    return (b.usdValue ?? -1) - (a.usdValue ?? -1);
  });
  return { options: sorted, quotedAt: new Date().toISOString(), quoteTtlSeconds: QUOTE_TTL_SECONDS };
}
