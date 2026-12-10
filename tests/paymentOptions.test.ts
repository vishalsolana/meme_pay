import { describe, expect, it } from "vitest";
import { getPaymentOptions } from "@/lib/paymentOptions";
import { BONK, PUMP, SOL, USDC, ata, mockChain, mockJupiter, newKey, settings } from "./helpers";

const DUST = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
const BAD = "HeLp6NuQkmYB4pYWo2zYs22mESHXPQYzXbB8n4V98jwC";
const ILLIQUID = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";

describe("getPaymentOptions", () => {
  it("lists every token with a status, ready-to-pay first", async () => {
    const payer = newKey();
    const chain = mockChain({
      lamports: new Map([[payer.toBase58(), 2_000_000_000]]),
      tokens: new Map([[ata(payer).toBase58(), 100_000n]]),
      wallet: [
        { mint: USDC.toBase58(), amount: 100_000n, decimals: 6 }, // 0.10 USDC, not enough
        { mint: BONK, amount: 10n ** 11n, decimals: 5 },
        { mint: PUMP, amount: 10n ** 15n, decimals: 6 },
        { mint: DUST, amount: 5n, decimals: 6 },
        { mint: BAD, amount: 10n ** 12n, decimals: 6 },
        { mint: ILLIQUID, amount: 10n ** 12n, decimals: 6 },
      ],
    });
    const { client } = mockJupiter({
      rates: { [BONK]: 0.019, [PUMP]: 0.0000016, [SOL]: 0.06 },
      exactOut: (m) => m !== PUMP,
      meta: {
        [BONK]: { symbol: "Bonk", decimals: 5, usdPrice: 0.0000019 },
        [PUMP]: { symbol: "MOIN", usdPrice: 0.0000017 },
        [SOL]: { symbol: "SOL", decimals: 9, usdPrice: 60 },
        [DUST]: { symbol: "DUST", usdPrice: 0.01 },
        [BAD]: { symbol: "SCAM", usdPrice: 1 },
        [ILLIQUID]: { symbol: "NOPE", usdPrice: 1 },
      },
    });

    const { options, quoteTtlSeconds } = await getPaymentOptions({
      payer,
      usdcMint: USDC,
      amount: 500_000n,
      chain,
      jupiter: client,
      settings: { ...settings, denylist: new Set([BAD]) },
    });
    const bySymbol = Object.fromEntries(options.map((o) => [o.symbol, o]));

    expect(quoteTtlSeconds).toBe(30);
    expect(bySymbol.Bonk).toMatchObject({ status: "ok", route: "MockAMM" });
    expect(bySymbol.MOIN.status).toBe("ok"); // ExactIn fallback
    expect(bySymbol.SOL.status).toBe("ok");
    expect(bySymbol.USDC).toMatchObject({ status: "insufficient", message: "Need 0.50 USDC" });
    expect(bySymbol.DUST.status).toBe("too_small");
    expect(bySymbol.SCAM.status).toBe("not_allowed");
    expect(bySymbol.NOPE).toMatchObject({ status: "no_route", message: "No swap route" });

    const statuses = options.map((o) => o.status);
    expect(statuses.slice(0, 3)).toEqual(["ok", "ok", "ok"]);
    expect(statuses.indexOf("insufficient")).toBeLessThan(statuses.indexOf("no_route"));
  });

  it("puts USDC first when it is enough (no swap needed)", async () => {
    const payer = newKey();
    const chain = mockChain({
      tokens: new Map([[ata(payer).toBase58(), 10_000_000n]]),
      wallet: [{ mint: USDC.toBase58(), amount: 10_000_000n, decimals: 6 }, { mint: BONK, amount: 10n ** 13n, decimals: 5 }],
    });
    const { client } = mockJupiter({ rates: { [BONK]: 0.019 }, meta: { [BONK]: { usdPrice: 0.0000019, decimals: 5 } } });
    const { options } = await getPaymentOptions({ payer, usdcMint: USDC, amount: 500_000n, chain, jupiter: client, settings });
    expect(options[0]).toMatchObject({ symbol: "USDC", status: "ok", payAmount: "0.50", route: "Direct USDC transfer" });
  });

  it("quotes at most maxTokensToQuote tokens (Jupiter rate limits)", async () => {
    const payer = newKey();
    const wallet = Array.from({ length: 6 }, () => ({ mint: newKey().toBase58(), amount: 10n ** 12n, decimals: 6 }));
    const { client, calls } = mockJupiter({ rates: Object.fromEntries(wallet.map((w) => [w.mint, 1])) });
    const { options } = await getPaymentOptions({ payer, usdcMint: USDC, amount: 500_000n, chain: mockChain({ wallet }), jupiter: client, settings: { ...settings, maxTokensToQuote: 2 } });
    expect(new Set(calls.map((c) => c.inputMint)).size).toBe(2);
    expect(options.filter((o) => o.status === "not_checked")).toHaveLength(4);
  });
});
