import { PublicKey } from "@solana/web3.js";
import { getDb } from "./db";
import { PaymentError } from "./errors";

/** Site settings editable in /admin. Empty string = not set (hidden or "coming soon" on the site). */
export interface SiteSettings {
  /** X (Twitter) profile link shown in the site header and footer. */
  twitterUrl: string;
  /** Contract address of Meme Pay's token (e.g. after a pump.fun launch). */
  tokenCa: string;
  /** Ticker shown next to the CA, without "$" (e.g. MEMEPAY). */
  tokenSymbol: string;
}

const KEYS: (keyof SiteSettings)[] = ["twitterUrl", "tokenCa", "tokenSymbol"];
const EMPTY: SiteSettings = { twitterUrl: "", tokenCa: "", tokenSymbol: "" };
// Short: the admin API and the pages run as separate bundles, each with its own copy of this cache.
const CACHE_MS = 5_000;
let cache: { at: number; value: SiteSettings } | undefined;

export async function getSiteSettings(): Promise<SiteSettings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  try {
    const rows = await getDb().setting.findMany({ where: { key: { in: KEYS } } });
    const value = { ...EMPTY };
    for (const r of rows) value[r.key as keyof SiteSettings] = r.value;
    cache = { at: Date.now(), value };
    return value;
  } catch (e) {
    // The site must render even if the database hiccups (or the migration hasn't run yet).
    console.error("[settings] could not load", (e as Error).message);
    return cache?.value ?? EMPTY;
  }
}

/** Validate and normalise admin input. Throws a readable error for the admin form. */
export function validateSettings(input: Record<string, unknown>): SiteSettings {
  const str = (k: keyof SiteSettings) => (typeof input[k] === "string" ? (input[k] as string).trim() : "");
  const out: SiteSettings = { twitterUrl: str("twitterUrl"), tokenCa: str("tokenCa"), tokenSymbol: str("tokenSymbol").replace(/^\$/, "") };

  if (out.twitterUrl) {
    if (/^@?[A-Za-z0-9_]{1,15}$/.test(out.twitterUrl)) out.twitterUrl = `https://x.com/${out.twitterUrl.replace(/^@/, "")}`;
    let url: URL;
    try {
      url = new URL(out.twitterUrl);
    } catch {
      throw new PaymentError("BAD_REQUEST", "X link must be a full link like https://x.com/memepay (or just the handle).");
    }
    if (url.protocol !== "https:" || !["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(url.hostname)) {
      throw new PaymentError("BAD_REQUEST", "X link must start with https://x.com/ or https://twitter.com/.");
    }
    out.twitterUrl = url.toString();
  }
  if (out.tokenCa) {
    try {
      out.tokenCa = new PublicKey(out.tokenCa).toBase58();
    } catch {
      throw new PaymentError("BAD_REQUEST", "Contract address is not a valid Solana address.");
    }
  }
  if (out.tokenSymbol && !/^[A-Za-z0-9]{1,12}$/.test(out.tokenSymbol)) {
    throw new PaymentError("BAD_REQUEST", "Ticker must be 1–12 letters or digits.");
  }
  return out;
}

export async function saveSiteSettings(input: Record<string, unknown>): Promise<SiteSettings> {
  const value = validateSettings(input);
  await getDb().$transaction(
    KEYS.map((key) => getDb().setting.upsert({ where: { key }, create: { key, value: value[key] }, update: { value: value[key] } })),
  );
  cache = { at: Date.now(), value };
  return value;
}

/** pump.fun page for a contract address. */
export const pumpFunUrl = (ca: string) => `https://pump.fun/coin/${ca}`;
