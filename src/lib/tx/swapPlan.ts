import type { JupiterClient, JupiterQuote } from "../jupiter";

export interface SwapPlan {
  quote: JupiterQuote;
  mode: "ExactIn" | "ExactOut";
  /** Expected input (what the customer most likely spends). */
  expectedIn: bigint;
  /** Worst-case input the transaction may take (ExactOut: input after slippage; ExactIn: fixed input). */
  maxIn: bigint;
  /** Guaranteed minimum USDC out (>= the amount the merchant must receive). */
  minOut: bigint;
  priceImpact: number;
}

export type PlanFailureReason = "NO_ROUTE" | "INSUFFICIENT_BALANCE" | "PRICE_IMPACT_TOO_HIGH";
export type PlanResult = { ok: true; plan: SwapPlan } | { ok: false; reason: PlanFailureReason; requiredIn?: bigint };

export interface PlanSwapParams {
  inputMint: string;
  usdcMint: string;
  /** USDC base units the swap must produce at minimum. */
  needed: bigint;
  /** How much of the input token the customer can spend (base units). */
  spendable: bigint;
  decimals: number;
  /** Used only for the first ExactIn guess; null is fine. */
  usdPrice: number | null;
  slippageBps: number;
  maxPriceImpact: number;
  maxAccounts: number;
  jupiter: JupiterClient;
}

/**
 * Start generous: multi-hop routes for long-tail tokens (e.g. PumpSwap -> SOL -> Meteora -> USDC)
 * need 40+ accounts but still fit thanks to lookup tables. Each retry asks Jupiter for a route that
 * touches fewer accounts, until the transaction fits in 1232 bytes.
 */
export const MAX_ACCOUNTS_STEPS = [64, 50, 40, 30, 22];

const MAX_EXACT_IN_ROUNDS = 4;
/** In ExactIn mode, aim for a minimum output this much above what's needed (0.5%), so small price moves don't fail the payment. */
const EXACT_IN_TARGET_NUM = 1005n;
const EXACT_IN_TARGET_DEN = 1000n;
/** Accept an ExactIn quote whose minimum output overshoots by at most 3% (the rest goes back to the customer as USDC change). */
const EXACT_IN_MAX_OVERSHOOT_NUM = 103n;
const EXACT_IN_MAX_OVERSHOOT_DEN = 100n;

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * Find a Jupiter route that turns `inputMint` into at least `needed` USDC.
 *
 * 1. ExactOut: ask for exactly `needed` USDC. Cleanest; supported by fewer AMMs.
 * 2. Otherwise ExactIn ("ExactIn + buffer"): choose an input amount whose *minimum* output
 *    after slippage is still >= needed, refining the amount from Jupiter's own quotes.
 *    Works for long-tail tokens (e.g. pump.fun) where ExactOut has no route. Any extra USDC
 *    stays in the customer's wallet.
 *
 * Either way the merchant transfer is for exactly `needed`; if the market moves past the
 * slippage limit, the swap fails and the whole transaction reverts.
 */
export async function planSwap(p: PlanSwapParams): Promise<PlanResult> {
  const base = { inputMint: p.inputMint, outputMint: p.usdcMint, slippageBps: p.slippageBps, maxAccounts: p.maxAccounts };

  const exactOut = await p.jupiter.quote({ ...base, amount: p.needed, swapMode: "ExactOut" });
  if (exactOut && BigInt(exactOut.outAmount) >= p.needed) {
    return finish(p, {
      quote: exactOut,
      mode: "ExactOut",
      expectedIn: BigInt(exactOut.inAmount),
      maxIn: BigInt(exactOut.otherAmountThreshold),
      minOut: p.needed,
      priceImpact: Number(exactOut.priceImpactPct) || 0,
    });
  }

  // ExactIn. First guess from the USD price (+ slippage + margin), else probe with the whole balance.
  let amountIn: bigint;
  if (p.usdPrice && p.usdPrice > 0) {
    const guess = (Number(p.needed) / 1e6 / p.usdPrice) * 10 ** p.decimals * (1 + p.slippageBps / 10_000 + 0.01);
    amountIn = BigInt(Math.max(1, Math.ceil(guess)));
  } else {
    amountIn = p.spendable;
  }

  let best: JupiterQuote | null = null;
  for (let round = 0; round < MAX_EXACT_IN_ROUNDS; round++) {
    if (amountIn <= 0n) break;
    const q = await p.jupiter.quote({ ...base, amount: amountIn, swapMode: "ExactIn" });
    if (!q) break;
    const minOut = BigInt(q.otherAmountThreshold);
    if (minOut >= p.needed) best = q;
    if (minOut >= p.needed && minOut * EXACT_IN_MAX_OVERSHOOT_DEN <= p.needed * EXACT_IN_MAX_OVERSHOOT_NUM) break;
    if (minOut === 0n) {
      amountIn *= 2n;
      continue;
    }
    // Scale the input so the minimum output lands ~0.5% above `needed`.
    const next = ceilDiv(amountIn * p.needed * EXACT_IN_TARGET_NUM, minOut * EXACT_IN_TARGET_DEN);
    if (next > p.spendable && amountIn >= p.spendable && minOut < p.needed) {
      return { ok: false, reason: "INSUFFICIENT_BALANCE", requiredIn: next };
    }
    amountIn = next === amountIn ? next + 1n : next;
  }

  if (!best) return { ok: false, reason: "NO_ROUTE" };
  return finish(p, {
    quote: best,
    mode: "ExactIn",
    expectedIn: BigInt(best.inAmount),
    maxIn: BigInt(best.inAmount),
    minOut: BigInt(best.otherAmountThreshold),
    priceImpact: Number(best.priceImpactPct) || 0,
  });
}

function finish(p: PlanSwapParams, plan: SwapPlan): PlanResult {
  if (plan.priceImpact > p.maxPriceImpact) return { ok: false, reason: "PRICE_IMPACT_TOO_HIGH" };
  if (plan.maxIn > p.spendable) return { ok: false, reason: "INSUFFICIENT_BALANCE", requiredIn: plan.maxIn };
  return { ok: true, plan };
}
