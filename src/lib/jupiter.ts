import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { getConfig } from "./config";

// Shapes below are taken from real responses of the Jupiter Swap API (/swap/v1).

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  /** ExactIn: minimum output after slippage. ExactOut: maximum input after slippage. */
  otherAmountThreshold: string;
  swapMode: "ExactIn" | "ExactOut";
  slippageBps: number;
  /** A fraction, not a percent: "0.18" means an 18% loss to price impact. */
  priceImpactPct: string;
  routePlan: { swapInfo: { label?: string } }[];
  [extra: string]: unknown;
}

export interface JupiterInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
}

export interface JupiterSwapInstructions {
  computeBudgetInstructions: JupiterInstruction[];
  setupInstructions: JupiterInstruction[];
  swapInstruction: JupiterInstruction;
  cleanupInstruction: JupiterInstruction | null;
  otherInstructions: JupiterInstruction[];
  addressLookupTableAddresses: string[];
  computeUnitLimit?: number;
  simulationError?: unknown;
}

export interface QuoteParams {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  swapMode: "ExactIn" | "ExactOut";
  slippageBps: number;
  /** Caps the accounts a route may use, so our own instructions still fit in the transaction. */
  maxAccounts: number;
}

export interface TokenMeta {
  symbol: string;
  name: string;
  icon: string | null;
  decimals: number;
  usdPrice: number | null;
}

/** Everything we use from Jupiter. Mocked in unit tests. */
export interface JupiterClient {
  /** null when Jupiter has no route for this pair/amount/mode. */
  quote(p: QuoteParams): Promise<JupiterQuote | null>;
  swapInstructions(quote: JupiterQuote, user: PublicKey): Promise<JupiterSwapInstructions>;
  tokens(mints: string[]): Promise<Map<string, TokenMeta>>;
}

export class JupiterError extends Error {}

/** Wallets with thousands of tokens (exchanges, airdrop magnets) would otherwise need dozens of lookups. */
const MAX_METADATA_LOOKUPS = 300;

export function toInstruction(ix: JupiterInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });
}

const MAX_RATE_LIMIT_RETRIES = 3;
/** Keyless public endpoint, used as a fallback when the configured one is rate-limited. */
const PUBLIC_API_URL = "https://lite-api.jup.ag";

// Jupiter allows only ~5 token-search calls per 10 s, and a few hundred quotes per 10 s, per IP.
// Requests are paced per endpoint and results cached in memory, shared by all requests.
const MIN_SPACING_MS = { tokens: 2_100, quote: 60, swap: 0 } as const;
const QUOTE_CACHE_MS = 10_000;
const META_FRESH_MS = 60_000; // prices move; refresh after a minute
const META_STALE_MS = 24 * 3_600_000; // but a stale name/icon beats none when Jupiter is busy

type Bucket = keyof typeof MIN_SPACING_MS;
const nextSlot: Record<Bucket, number> = { tokens: 0, quote: 0, swap: 0 };
const quoteCache = new Map<string, { at: number; value: Promise<JupiterQuote | null> }>();
const metaCache = new Map<string, { at: number; meta: TokenMeta }>();

/** Wait for this endpoint's next free slot. */
async function pace(bucket: Bucket) {
  const now = Date.now();
  const slot = Math.max(now, nextSlot[bucket]);
  nextSlot[bucket] = slot + MIN_SPACING_MS[bucket];
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

/** For tests. */
export function resetJupiterCache() {
  quoteCache.clear();
  metaCache.clear();
  for (const b of Object.keys(nextSlot) as Bucket[]) nextSlot[b] = 0;
}

export function createJupiterClient(): JupiterClient {
  const { JUPITER_API_URL, JUPITER_API_KEY } = getConfig();
  const base = JUPITER_API_URL.replace(/\/+$/, "");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (JUPITER_API_KEY) headers["x-api-key"] = JUPITER_API_KEY;
  const canFallBack = base !== PUBLIC_API_URL;

  async function send(url: string, hdrs: Record<string, string>, bucket: Bucket, init?: RequestInit) {
    for (let attempt = 0; ; attempt++) {
      await pace(bucket);
      const res = await fetch(url, { ...init, headers: hdrs, signal: AbortSignal.timeout(10_000) });
      // Rate limited: back off (honouring Retry-After, with jitter) and retry.
      if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        await res.body?.cancel();
        const retryAfter = Number(res.headers.get("retry-after"));
        const wait = retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 700 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, wait + Math.random() * 300));
        continue;
      }
      return res;
    }
  }

  async function call(path: string, bucket: Bucket, init?: RequestInit) {
    let res = await send(`${base}${path}`, headers, bucket, init);
    // Configured endpoint still rate-limited (or the key was refused): try the public one once.
    if (canFallBack && [401, 403, 429].includes(res.status)) {
      await res.body?.cancel();
      res = await send(`${PUBLIC_API_URL}${path}`, { "content-type": "application/json" }, bucket, init);
    }
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { ok: res.ok, status: res.status, body };
  }

  async function fetchQuote(p: QuoteParams): Promise<JupiterQuote | null> {
    const q = new URLSearchParams({
      inputMint: p.inputMint,
      outputMint: p.outputMint,
      amount: p.amount.toString(),
      swapMode: p.swapMode,
      slippageBps: String(p.slippageBps),
      maxAccounts: String(p.maxAccounts),
    });
    const r = await call(`/swap/v1/quote?${q}`, "quote");
    if (r.ok) return r.body as JupiterQuote;
    // 400/404 means "no route" for this pair/amount/mode; anything else (429, 5xx) is an outage.
    if (r.status === 400 || r.status === 404) return null;
    throw new JupiterError(`Jupiter quote failed (${r.status})`);
  }

  return {
    quote(p) {
      // Identical quotes within a few seconds (page refreshes, building right after listing) are shared.
      const key = [p.inputMint, p.outputMint, p.amount, p.swapMode, p.slippageBps, p.maxAccounts].join("|");
      const now = Date.now();
      for (const [k, v] of quoteCache) if (now - v.at > QUOTE_CACHE_MS) quoteCache.delete(k);
      const hit = quoteCache.get(key);
      if (hit) return hit.value;
      const value = fetchQuote(p);
      quoteCache.set(key, { at: now, value });
      value.catch(() => quoteCache.delete(key)); // never cache failures
      return value;
    },

    async swapInstructions(quote, user) {
      const r = await call(`/swap/v1/swap-instructions`, "swap", {
        method: "POST",
        body: JSON.stringify({
          userPublicKey: user.toBase58(),
          quoteResponse: quote,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
        }),
      });
      if (!r.ok) throw new JupiterError(`Jupiter swap-instructions failed (${r.status})`);
      return r.body as JupiterSwapInstructions;
    },

    async tokens(mints) {
      const out = new Map<string, TokenMeta>();
      const now = Date.now();
      const wanted = [...new Set(mints)].slice(0, MAX_METADATA_LOOKUPS);
      const toFetch = wanted.filter((m) => {
        const c = metaCache.get(m);
        return !c || now - c.at > META_FRESH_MS;
      });
      // The search endpoint takes up to 50 comma-separated mints per call.
      for (let i = 0; i < toFetch.length; i += 50) {
        let r;
        try {
          r = await call(`/tokens/v2/search?query=${toFetch.slice(i, i + 50).join(",")}`, "tokens");
        } catch {
          continue; // network trouble: fall back to cached entries below
        }
        if (!r.ok || !Array.isArray(r.body)) continue;
        for (const t of r.body as Record<string, unknown>[]) {
          if (typeof t.id !== "string") continue;
          metaCache.set(t.id, {
            at: Date.now(),
            meta: {
              symbol: String(t.symbol ?? "?"),
              name: String(t.name ?? ""),
              icon: typeof t.icon === "string" ? t.icon : null,
              decimals: Number(t.decimals ?? 0),
              usdPrice: typeof t.usdPrice === "number" && t.usdPrice > 0 ? t.usdPrice : null,
            },
          });
        }
      }
      for (const m of wanted) {
        const c = metaCache.get(m);
        if (c && Date.now() - c.at <= META_STALE_MS) out.set(m, c.meta);
      }
      return out;
    },
  };
}
