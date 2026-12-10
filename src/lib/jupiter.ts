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

const MAX_RATE_LIMIT_RETRIES = 4;

export function createJupiterClient(): JupiterClient {
  const { JUPITER_API_URL, JUPITER_API_KEY } = getConfig();
  const base = JUPITER_API_URL.replace(/\/+$/, "");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (JUPITER_API_KEY) headers["x-api-key"] = JUPITER_API_KEY;

  async function call(path: string, init?: RequestInit) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(10_000) });
      // Rate limited: back off (honouring Retry-After, with jitter) and retry up to 4 times.
      if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        await res.body?.cancel();
        const retryAfter = Number(res.headers.get("retry-after"));
        const wait = retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 600 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, wait + Math.random() * 300));
        continue;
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
  }

  return {
    async quote(p) {
      const q = new URLSearchParams({
        inputMint: p.inputMint,
        outputMint: p.outputMint,
        amount: p.amount.toString(),
        swapMode: p.swapMode,
        slippageBps: String(p.slippageBps),
        maxAccounts: String(p.maxAccounts),
      });
      const r = await call(`/swap/v1/quote?${q}`);
      if (r.ok) return r.body as JupiterQuote;
      // 400/404 means "no route" for this pair/amount/mode; anything else (429, 5xx) is an outage.
      if (r.status === 400 || r.status === 404) return null;
      throw new JupiterError(`Jupiter quote failed (${r.status})`);
    },

    async swapInstructions(quote, user) {
      const r = await call(`/swap/v1/swap-instructions`, {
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
      const wanted = [...new Set(mints)].slice(0, MAX_METADATA_LOOKUPS);
      // The search endpoint takes up to 50 comma-separated mints per call.
      for (let i = 0; i < wanted.length; i += 50) {
        const r = await call(`/tokens/v2/search?query=${wanted.slice(i, i + 50).join(",")}`);
        if (!r.ok || !Array.isArray(r.body)) continue;
        for (const t of r.body as Record<string, unknown>[]) {
          if (typeof t.id !== "string") continue;
          out.set(t.id, {
            symbol: String(t.symbol ?? "?"),
            name: String(t.name ?? ""),
            icon: typeof t.icon === "string" ? t.icon : null,
            decimals: Number(t.decimals ?? 0),
            usdPrice: typeof t.usdPrice === "number" && t.usdPrice > 0 ? t.usdPrice : null,
          });
        }
      }
      return out;
    },
  };
}
