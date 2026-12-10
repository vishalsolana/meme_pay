import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ChainReader, WalletToken } from "@/lib/chain";
import type { JupiterClient, JupiterQuote, JupiterSwapInstructions, QuoteParams, TokenMeta } from "@/lib/jupiter";

export const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const newKey = () => Keypair.generate().publicKey;
export const ata = (owner: PublicKey, mint = USDC) => getAssociatedTokenAddressSync(mint, owner, true);

/** In-memory chain: lamports per wallet, token amounts per token account. */
export function mockChain(
  state: {
    lamports?: Map<string, number>;
    tokens?: Map<string, bigint>;
    priorityFee?: number;
    wallet?: WalletToken[];
    /** Simulated token amounts after a test swap (default: unknown, so no calibration happens). */
    simulate?: ChainReader["simulateTokenAmounts"];
  } = {},
): ChainReader {
  const lamports = state.lamports ?? new Map();
  const tokens = state.tokens ?? new Map();
  return {
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1000 }),
    getLamports: async (addrs) => addrs.map((a) => lamports.get(a.toBase58()) ?? 0),
    getTokenAmounts: async (accts) => accts.map((a) => tokens.get(a.toBase58()) ?? null),
    getPriorityFee: async () => state.priorityFee ?? 10_000,
    getWalletTokens: async () => state.wallet ?? [],
    getLookupTables: async () => [],
    simulateTokenAmounts: state.simulate ?? (async (_tx, accts) => ({ ok: true, amounts: accts.map(() => null) })),
  };
}

/**
 * Fake Jupiter with a constant exchange rate: 1 base unit of input = `rate` USDC base units.
 * ExactIn: minOut = out * (1 - slippage). ExactOut: maxIn = in * (1 + slippage).
 */
export function mockJupiter(opts: {
  rates?: Record<string, number>;
  exactOut?: boolean | ((mint: string) => boolean);
  impact?: number;
  meta?: Record<string, Partial<TokenMeta>>;
  swapAccounts?: number;
  fail?: "quote" | "swap";
} = {}) {
  const calls: QuoteParams[] = [];
  const swapQuotes: JupiterQuote[] = [];
  const client: JupiterClient = {
    async quote(p) {
      calls.push(p);
      if (opts.fail === "quote") throw new (await import("@/lib/jupiter")).JupiterError("down");
      const rate = opts.rates?.[p.inputMint];
      if (rate === undefined) return null;
      const slip = p.slippageBps / 10_000;
      const base = { inputMint: p.inputMint, outputMint: p.outputMint, swapMode: p.swapMode, slippageBps: p.slippageBps, priceImpactPct: String(opts.impact ?? 0.001), routePlan: [{ swapInfo: { label: "MockAMM" } }] };
      if (p.swapMode === "ExactOut") {
        const allowed = typeof opts.exactOut === "function" ? opts.exactOut(p.inputMint) : (opts.exactOut ?? true);
        if (!allowed) return null;
        const inAmt = BigInt(Math.ceil(Number(p.amount) / rate));
        return { ...base, inAmount: inAmt.toString(), outAmount: p.amount.toString(), otherAmountThreshold: BigInt(Math.ceil(Number(inAmt) * (1 + slip))).toString() } as JupiterQuote;
      }
      const out = BigInt(Math.floor(Number(p.amount) * rate));
      return { ...base, inAmount: p.amount.toString(), outAmount: out.toString(), otherAmountThreshold: BigInt(Math.floor(Number(out) * (1 - slip))).toString() } as JupiterQuote;
    },
    async swapInstructions(quote, user) {
      swapQuotes.push(quote);
      if (opts.fail === "swap") throw new (await import("@/lib/jupiter")).JupiterError("down");
      const ix = (programId: string, n: number) => ({
        programId,
        accounts: [{ pubkey: user.toBase58(), isSigner: true, isWritable: true }, ...Array.from({ length: n }, () => ({ pubkey: newKey().toBase58(), isSigner: false, isWritable: true }))],
        data: Buffer.from([1, 2, 3]).toString("base64"),
      });
      return {
        computeBudgetInstructions: [ix("ComputeBudget111111111111111111111111111111", 0)],
        setupInstructions: [ix(SETUP_PROGRAM, 2)],
        swapInstruction: ix(JUPITER_PROGRAM, opts.swapAccounts ?? 8),
        cleanupInstruction: ix(CLEANUP_PROGRAM, 1),
        otherInstructions: [],
        addressLookupTableAddresses: [],
        computeUnitLimit: 150_000,
      } satisfies JupiterSwapInstructions;
    },
    async tokens(mints) {
      return new Map(mints.filter((m) => opts.meta?.[m]).map((m) => [m, { symbol: "?", name: "", icon: null, decimals: 6, usdPrice: null, ...opts.meta![m] }]));
    },
  };
  return { client, calls, swapQuotes };
}

export const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
export const SETUP_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const CLEANUP_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
export const PUMP = "5EuoF1TbzjLL8yt2S9g4rSj5e4t23YmuTFFurNKJpump";
export const SOL = "So11111111111111111111111111111111111111112";
export const settings = { slippageBps: 100, maxPriceImpact: 0.05, denylist: new Set<string>(), maxTokensToQuote: 8 };
