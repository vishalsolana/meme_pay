import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { NATIVE_SOL_MINT } from "../chain";

/** What a transaction builder needs to let Meme Pay's gas wallet pay the network fee. */
export interface SponsorInfo {
  /** Gas wallet: the fee payer, and payer of rent for new token accounts. */
  publicKey: PublicKey;
  /** Gas wallet's USDC account, which receives the USDC that repays account rent. */
  usdcAccount: PublicKey;
  /** USD price of SOL, to convert account rent into USDC. */
  solUsdPrice: number;
  /** Cap on lamports spent per transaction (base fee + priority fee). */
  maxFeeLamports: number;
}

export const BASE_FEE_LAMPORTS = 5_000;
/** A sponsored transaction has two signatures: the gas wallet and the customer. */
export const SPONSORED_BASE_FEE_LAMPORTS = 2 * BASE_FEE_LAMPORTS;
/** Rent recovery is rounded up by this much, so SOL price moves don't leave the gas wallet short. */
const RENT_PRICE_BUFFER = 1.03;

/**
 * USDC (base units) the customer repays for new token accounts the gas wallet funds.
 * Rent is a deposit that ends up owned by the account holder, so it can't be given away for free:
 * anyone could open accounts, close them, and keep the SOL.
 */
export function rentInUsdc(rentLamports: number, solUsdPrice: number): bigint {
  if (rentLamports <= 0) return 0n;
  return BigInt(Math.ceil(((rentLamports / 1e9) * solUsdPrice * RENT_PRICE_BUFFER) * 1e6));
}

/** Priority price (micro-lamports per CU) capped so base fee + priority fee stays within the sponsor's budget. */
export function cappedPriorityFee(microLamportsPerCu: number, computeUnits: number, sponsor: SponsorInfo): number {
  const budget = Math.max(0, sponsor.maxFeeLamports - SPONSORED_BASE_FEE_LAMPORTS);
  const cap = Math.floor((budget * 1_000_000) / computeUnits);
  return Math.max(1, Math.min(microLamportsPerCu, cap));
}

/**
 * Make the gas wallet fund new token accounts that Jupiter's setup instructions create for the customer.
 * Wrapped-SOL accounts are left to the customer: they pay with SOL anyway, and the account is closed
 * (rent refunded to them) in the same transaction.
 */
export function sponsorAccountCreation(ixs: TransactionInstruction[], customer: PublicKey, sponsor: PublicKey) {
  let created = 0;
  for (const ix of ixs) {
    if (!ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) continue;
    // Create / CreateIdempotent accounts: [funding, ata, owner, mint, system program, token program]
    const [funding, , , mint] = ix.keys;
    if (!funding?.pubkey.equals(customer) || !mint || mint.pubkey.toBase58() === NATIVE_SOL_MINT) continue;
    ix.keys[0] = { pubkey: sponsor, isSigner: true, isWritable: true };
    created++;
  }
  return created;
}
