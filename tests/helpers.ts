import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ChainReader } from "@/lib/chain";

export const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const newKey = () => Keypair.generate().publicKey;
export const ata = (owner: PublicKey, mint = USDC) => getAssociatedTokenAddressSync(mint, owner, true);

/** In-memory chain: lamports per wallet, token amounts per token account. */
export function mockChain(state: { lamports?: Map<string, number>; tokens?: Map<string, bigint>; priorityFee?: number } = {}): ChainReader {
  const lamports = state.lamports ?? new Map();
  const tokens = state.tokens ?? new Map();
  return {
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1000 }),
    getLamports: async (addrs) => addrs.map((a) => lamports.get(a.toBase58()) ?? 0),
    getTokenAmounts: async (accts) => accts.map((a) => tokens.get(a.toBase58()) ?? null),
    getPriorityFee: async () => state.priorityFee ?? 10_000,
  };
}
