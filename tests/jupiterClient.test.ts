import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigCache } from "../src/lib/config";
import { createJupiterClient, JupiterError, resetJupiterCache } from "../src/lib/jupiter";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const quoteParams = { inputMint: SOL, outputMint: USDC, amount: 1000n, swapMode: "ExactIn" as const, slippageBps: 100, maxAccounts: 64 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.APP_URL = "https://pay.example.com";
  process.env.DATABASE_URL = "postgresql://unused";
  process.env.SOLANA_RPC_URL = "https://rpc.example.com";
  process.env.JUPITER_API_URL = "https://api.jup.ag";
  process.env.JUPITER_API_KEY = "test-key";
  resetConfigCache();
  resetJupiterCache();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.JUPITER_API_URL;
  delete process.env.JUPITER_API_KEY;
  resetConfigCache();
});

/** Runs a promise to completion while fast-forwarding the pacing/backoff timers. */
async function run<T>(p: Promise<T>): Promise<T> {
  let done = false;
  p.finally(() => (done = true)).catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(500);
  return p;
}

describe("Jupiter client", () => {
  it("sends the API key and shares identical quotes made within a few seconds", async () => {
    fetchMock.mockImplementation(async () => json(200, { outAmount: "5" }));
    const j = createJupiterClient();
    const [a, b] = await run(Promise.all([j.quote(quoteParams), j.quote(quoteParams)]));
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers["x-api-key"]).toBe("test-key");

    vi.advanceTimersByTime(11_000); // cache expired
    await run(j.quote(quoteParams));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to the keyless public API when the keyed one stays rate-limited", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("https://api.jup.ag") ? json(429, {}) : json(200, { outAmount: "7" }),
    );
    const q = await run(createJupiterClient().quote(quoteParams));
    expect(q?.outAmount).toBe("7");
    const last = fetchMock.mock.calls.at(-1)!;
    expect(last[0]).toMatch(/^https:\/\/lite-api\.jup\.ag\/swap\/v1\/quote/);
    expect(last[1].headers["x-api-key"]).toBeUndefined();
  });

  it("does not cache failures", async () => {
    fetchMock.mockResolvedValueOnce(json(500, {})).mockResolvedValue(json(200, { outAmount: "9" }));
    const j = createJupiterClient();
    await expect(run(j.quote(quoteParams))).rejects.toBeInstanceOf(JupiterError);
    expect((await run(j.quote(quoteParams)))?.outAmount).toBe("9");
  });

  it("caches token info and keeps showing it when Jupiter is busy", async () => {
    fetchMock.mockResolvedValueOnce(json(200, [{ id: SOL, symbol: "SOL", name: "Wrapped SOL", decimals: 9, usdPrice: 150 }]));
    const j = createJupiterClient();
    expect((await run(j.tokens([SOL]))).get(SOL)?.symbol).toBe("SOL");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await run(j.tokens([SOL])); // fresh: no new request
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(120_000); // stale, and Jupiter now refuses everything
    fetchMock.mockResolvedValue(json(429, {}));
    expect((await run(j.tokens([SOL]))).get(SOL)?.usdPrice).toBe(150);
  });
});
