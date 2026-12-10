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
  /** Expose POST /api/tx/[id]/simulate. Each call costs RPC credits, so off by default. */
  ENABLE_DRY_RUN_API: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | undefined;

/** Read and validate env lazily, so `next build` works without a .env file. */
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
