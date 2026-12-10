import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { getConfig } from "./config";
import { NATIVE_SOL_MINT, type ChainReader } from "./chain";
import type { JupiterClient } from "./jupiter";
import type { SponsorInfo } from "./tx/sponsorTx";

/**
 * Meme Pay's gas wallet: our own keypair (never a customer's or merchant's) that pays the network fee
 * so customers need no SOL. It only signs transactions this server built, after building them.
 */

const STATUS_CACHE_MS = 30_000;
const WINDOW_MS = 10 * 60_000;

let loaded: { path: string; keypair: Keypair | null; error: string | null } | undefined;
let status: { at: number; lamports: number; usdcAccountExists: boolean } | undefined;
const recent = new Map<string, number[]>();

export type Sponsorship = { ok: true; info: SponsorInfo; keypair: Keypair } | { ok: false; reason: string };

function loadKeypair(): { keypair: Keypair | null; error: string | null } {
  const path = getConfig().GAS_WALLET_KEYPAIR_PATH;
  if (loaded?.path === path) return loaded;
  let keypair: Keypair | null = null;
  let error: string | null = null;
  if (!path) {
    error = "GAS_WALLET_KEYPAIR_PATH is not set";
  } else {
    try {
      const bytes = JSON.parse(readFileSync(path, "utf8"));
      keypair = Keypair.fromSecretKey(Uint8Array.from(bytes));
    } catch (e) {
      error = `could not read the gas wallet keypair file (${(e as Error).message.split("\n")[0]})`;
      console.error(`[gas wallet] ${error}`);
    }
  }
  loaded = { path, keypair, error };
  return loaded;
}

async function readStatus(pubkey: PublicKey, usdcAccount: PublicKey, chain: ChainReader) {
  if (!status || Date.now() - status.at > STATUS_CACHE_MS) {
    const [[lamports], [usdc]] = await Promise.all([chain.getLamports([pubkey]), chain.getTokenAmounts([usdcAccount])]);
    status = { at: Date.now(), lamports, usdcAccountExists: usdc !== null };
  }
  return status;
}

function usedRecently(payer: string, now = Date.now()) {
  const list = (recent.get(payer) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.set(payer, list);
  return list.length;
}

/** Can the gas wallet pay for this customer's transaction? If not, the customer pays their own fees. */
export async function sponsorFor(payer: PublicKey, chain: ChainReader, jupiter: JupiterClient): Promise<Sponsorship> {
  const cfg = getConfig();
  const { keypair, error } = loadKeypair();
  if (!keypair) return { ok: false, reason: error ?? "no gas wallet" };
  if (usedRecently(payer.toBase58()) >= cfg.GAS_MAX_PER_WALLET) return { ok: false, reason: "per-wallet limit reached" };

  const usdcAccount = getAssociatedTokenAddressSync(new PublicKey(cfg.USDC_MINT), keypair.publicKey);
  const [s, meta] = await Promise.all([
    readStatus(keypair.publicKey, usdcAccount, chain),
    jupiter.tokens([NATIVE_SOL_MINT]).catch(() => new Map()),
  ]);
  if (s.lamports < cfg.GAS_WALLET_MIN_SOL * 1e9) {
    console.warn(`[gas wallet] balance low (${s.lamports / 1e9} SOL): customers pay their own fees until it is topped up`);
    return { ok: false, reason: "gas wallet balance low" };
  }
  if (!s.usdcAccountExists) {
    console.warn("[gas wallet] has no USDC account yet: run `npm run gas-wallet -- init`");
    return { ok: false, reason: "gas wallet has no USDC account" };
  }
  const solUsdPrice = meta.get(NATIVE_SOL_MINT)?.usdPrice;
  if (!solUsdPrice) return { ok: false, reason: "SOL price unavailable" };

  return {
    ok: true,
    keypair,
    info: { publicKey: keypair.publicKey, usdcAccount, solUsdPrice, maxFeeLamports: cfg.GAS_MAX_FEE_LAMPORTS },
  };
}

/** Count a sponsored transaction against the customer's per-wallet limit. */
export function recordSponsored(payer: PublicKey) {
  const key = payer.toBase58();
  usedRecently(key);
  recent.get(key)!.push(Date.now());
}

/** For the admin page. */
export async function gasWalletStatus(chain: ChainReader) {
  const cfg = getConfig();
  const { keypair, error } = loadKeypair();
  if (!keypair) return { configured: false as const, error };
  const usdcAccount = getAssociatedTokenAddressSync(new PublicKey(cfg.USDC_MINT), keypair.publicKey);
  const [[lamports], [usdc]] = await Promise.all([chain.getLamports([keypair.publicKey]), chain.getTokenAmounts([usdcAccount])]);
  return {
    configured: true as const,
    address: keypair.publicKey.toBase58(),
    sol: lamports / 1e9,
    usdc: usdc === null ? null : Number(usdc) / 1e6,
    minSol: cfg.GAS_WALLET_MIN_SOL,
    active: lamports >= cfg.GAS_WALLET_MIN_SOL * 1e9 && usdc !== null,
  };
}

/** For tests. */
export function resetGasWallet() {
  loaded = undefined;
  status = undefined;
  recent.clear();
}
