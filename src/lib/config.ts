import { z } from "zod";

const schema = z.object({
  APP_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  SOLANA_CLUSTER: z.enum(["mainnet-beta", "devnet"]).default("mainnet-beta"),
  SOLANA_RPC_URL: z.string().url(),
  USDC_MINT: z.string().default("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
  PRIORITY_FEE_MICROLAMPORTS: z.coerce.number().int().nonnegative().default(50_000),
  MAX_PRIORITY_FEE_MICROLAMPORTS: z.coerce.number().int().positive().default(2_000_000),
  PAYMENT_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  /** Jupiter API host. lite-api.jup.ag is keyless; api.jup.ag accepts an API key (JUPITER_API_KEY). */
  JUPITER_API_URL: z.string().url().default("https://lite-api.jup.ag"),
  JUPITER_API_KEY: z.string().optional(),
  /** Slippage tolerance for swaps, in basis points (100 = 1%). */
  SLIPPAGE_BPS: z.coerce.number().int().min(1).max(5000).default(100),
  /** Refuse routes whose price impact is worse than this fraction (0.05 = 5%). */
  MAX_PRICE_IMPACT: z.coerce.number().positive().max(1).default(0.05),
  /** Comma-separated token mints customers may never pay with. */
  TOKEN_DENYLIST: z.string().default("").transform((s) => new Set(s.split(",").map((m) => m.trim()).filter(Boolean))),
  /** At most this many tokens are quoted per wallet (Jupiter rate limits). */
  MAX_TOKENS_TO_QUOTE: z.coerce.number().int().min(1).max(30).default(8),
  /** Expose POST /api/tx/[id]/simulate. Each call costs RPC credits, so off by default. */
  ENABLE_DRY_RUN_API: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  /**
   * Gas wallet: Meme Pay's own keypair file (solana-keygen JSON) that pays network fees for customers.
   * Empty = customers pay their own fees in SOL. Create it with `npm run gas-wallet -- create <path>`.
   */
  GAS_WALLET_KEYPAIR_PATH: z.string().default(""),
  /** Below this balance (SOL) sponsoring pauses and customers pay their own fees. */
  GAS_WALLET_MIN_SOL: z.coerce.number().nonnegative().default(0.02),
  /** Most the gas wallet spends on one transaction's network fee, in lamports (priority fee is capped to fit). */
  GAS_MAX_FEE_LAMPORTS: z.coerce.number().int().positive().default(100_000),
  /** Sponsored transactions one customer wallet may request per 10 minutes. */
  GAS_MAX_PER_WALLET: z.coerce.number().int().positive().default(10),
  /** Signs merchant login sessions. 32+ random characters (openssl rand -base64 32). Changing it logs everyone out. */
  SESSION_SECRET: z.string().default(""),
  /** Password for /admin. Leave empty to turn the admin panel off. At least 12 characters. */
  ADMIN_PASSWORD: z
    .string()
    .default("")
    .refine((v) => v === "" || v.length >= 12, "must be at least 12 characters (or empty to disable /admin)"),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | undefined;

/** Read and validate env lazily, so `next build` works without a .env file. */
/** For tests. */
export function resetConfigCache() {
  cached = undefined;
}

export function getConfig(): AppConfig {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment configuration: ${issues}`);
    }
    cached = { ...parsed.data, APP_URL: parsed.data.APP_URL.replace(/\/+$/, "") };
  }
  return cached;
}
