import { describe, expect, it } from "vitest";
import { planSwap } from "@/lib/tx/swapPlan";
import { BONK, PUMP, USDC, mockJupiter } from "./helpers";

// 1 BONK base unit (5 decimals) = 0.0000019 USD => 0.019 USDC base units per base unit.
const BONK_RATE = 0.019;
const base = { usdcMint: USDC.toBase58(), needed: 500_000n, decimals: 5, slippageBps: 100, maxPriceImpact: 0.05, maxAccounts: 40 };

describe("planSwap", () => {
  it("uses ExactOut when Jupiter has an ExactOut route", async () => {
    const { client } = mockJupiter({ rates: { [BONK]: BONK_RATE } });
    const r = await planSwap({ ...base, inputMint: BONK, spendable: 10n ** 12n, usdPrice: 0.0000019, jupiter: client });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.mode).toBe("ExactOut");
    expect(r.plan.minOut).toBe(500_000n);
    // max input = expected input + 1% slippage
    expect(r.plan.maxIn).toBe(BigInt(Math.ceil(Number(r.plan.expectedIn) * 1.01)));
  });

  it("falls back to ExactIn (pump.fun bonding curve) and guarantees at least the needed USDC", async () => {
    const { client, calls } = mockJupiter({ rates: { [PUMP]: 0.0000016 }, exactOut: false });
    const r = await planSwap({ ...base, decimals: 6, inputMint: PUMP, spendable: 10n ** 15n, usdPrice: 0.0000017, jupiter: client });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.mode).toBe("ExactIn");
    expect(r.plan.minOut).toBeGreaterThanOrEqual(500_000n);
    expect(Number(r.plan.minOut)).toBeLessThanOrEqual(500_000 * 1.03); // no big overpayment
    expect(calls[0].swapMode).toBe("ExactOut");
    expect(calls.filter((c) => c.swapMode === "ExactIn").length).toBeLessThanOrEqual(4);
  });

  it("ExactIn works without a USD price, starting from the balance and scaling down", async () => {
    const { client } = mockJupiter({ rates: { [PUMP]: 0.0000016 }, exactOut: false });
    const r = await planSwap({ ...base, decimals: 6, inputMint: PUMP, spendable: 10n ** 13n, usdPrice: null, jupiter: client });
    expect(r.ok && r.plan.minOut >= 500_000n && Number(r.plan.minOut) <= 500_000 * 1.03).toBe(true);
  });

  it("reports insufficient balance with the amount required", async () => {
    const { client } = mockJupiter({ rates: { [BONK]: BONK_RATE } });
    const r = await planSwap({ ...base, inputMint: BONK, spendable: 1_000n, usdPrice: 0.0000019, jupiter: client });
    expect(r).toMatchObject({ ok: false, reason: "INSUFFICIENT_BALANCE" });
    if (!r.ok) expect(r.requiredIn! > 1_000n).toBe(true);
  });

  it("reports insufficient balance in ExactIn mode too", async () => {
    const { client } = mockJupiter({ rates: { [PUMP]: 0.0000016 }, exactOut: false });
    const r = await planSwap({ ...base, decimals: 6, inputMint: PUMP, spendable: 1_000_000n, usdPrice: 0.0000017, jupiter: client });
    expect(r).toMatchObject({ ok: false, reason: "INSUFFICIENT_BALANCE" });
  });

  it("refuses routes with too much price impact", async () => {
    const { client } = mockJupiter({ rates: { [BONK]: BONK_RATE }, impact: 0.08 });
    const r = await planSwap({ ...base, inputMint: BONK, spendable: 10n ** 12n, usdPrice: 0.0000019, jupiter: client });
    expect(r).toEqual({ ok: false, reason: "PRICE_IMPACT_TOO_HIGH" });
  });

  it("reports no route when Jupiter can't swap the token at all", async () => {
    const { client } = mockJupiter({ rates: {} });
    const r = await planSwap({ ...base, inputMint: PUMP, spendable: 10n ** 12n, usdPrice: 0.000001, jupiter: client });
    expect(r).toEqual({ ok: false, reason: "NO_ROUTE" });
  });

  it("passes slippage and maxAccounts through to Jupiter", async () => {
    const { client, calls } = mockJupiter({ rates: { [BONK]: BONK_RATE } });
    await planSwap({ ...base, slippageBps: 250, maxAccounts: 22, inputMint: BONK, spendable: 10n ** 12n, usdPrice: null, jupiter: client });
    expect(calls[0]).toMatchObject({ slippageBps: 250, maxAccounts: 22, outputMint: USDC.toBase58(), amount: 500_000n });
  });
});
