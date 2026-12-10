import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { ChainReader } from "../chain";
import { PaymentError } from "../errors";
import { USDC_DECIMALS, formatUsdc } from "../amount";
import { BASE_FEE_LAMPORTS, cappedPriorityFee, rentInUsdc, type SponsorInfo } from "./sponsorTx";

/** Rent for a new token account (165 bytes), paid by the customer only if the merchant has no USDC account yet. */
export const TOKEN_ACCOUNT_RENT_LAMPORTS = 2_039_280;
/** Plain USDC payment: ~6k CU transfer + ~25k CU idempotent ATA create, with headroom. */
export const USDC_PAYMENT_COMPUTE_UNITS = 60_000;

export interface BuildUsdcPaymentParams {
  payer: PublicKey;
  merchant: PublicKey;
  usdcMint: PublicKey;
  /** Exact USDC (base units) the merchant must receive. */
  amount: bigint;
  /** Unique per-payment key, attached read-only so the payment can be found on-chain. */
  reference: PublicKey;
  chain: ChainReader;
  /** When set, Meme Pay's gas wallet pays the network fee (and fronts account rent, repaid in USDC). */
  sponsor?: SponsorInfo;
}

export interface BuiltTransaction {
  transaction: VersionedTransaction;
  lastValidBlockHeight: number;
  /** True if the transaction also creates the merchant's USDC account. */
  createsMerchantAccount: boolean;
  priorityFeeMicroLamports: number;
  /** True if the gas wallet is the fee payer: the transaction must also be signed by it. */
  sponsored: boolean;
  /** USDC the customer repays the gas wallet for new token accounts (0 if none or not sponsored). */
  setupFeeUsdc: bigint;
}

/** USDC transfer from the customer that repays the gas wallet for account rent. */
export function rentRepayment(payerUsdcAta: PublicKey, usdcMint: PublicKey, payer: PublicKey, sponsor: SponsorInfo, amount: bigint) {
  return createTransferCheckedInstruction(payerUsdcAta, usdcMint, sponsor.usdcAccount, payer, amount, USDC_DECIMALS);
}

export function priorityFeeLamports(computeUnits: number, microLamportsPerCu: number): number {
  return Math.ceil((computeUnits * microLamportsPerCu) / 1_000_000);
}

/**
 * Step 1: the customer already holds USDC. One v0 transaction:
 *   1. compute unit limit + price
 *   2. create merchant USDC account (only if missing)
 *   3. transferChecked payer -> merchant, exact amount, with the reference key attached
 */
export async function buildUsdcPaymentTx(p: BuildUsdcPaymentParams): Promise<BuiltTransaction> {
  if (p.amount <= 0n) throw new PaymentError("BAD_REQUEST", "Amount must be positive.");
  if (p.payer.equals(p.merchant)) throw new PaymentError("BAD_REQUEST", "The merchant cannot pay themselves.");

  const payerAta = getAssociatedTokenAddressSync(p.usdcMint, p.payer, true);
  const merchantAta = getAssociatedTokenAddressSync(p.usdcMint, p.merchant, true);

  const [[payerLamports], [payerUsdc, merchantUsdc], priorityFee, { blockhash, lastValidBlockHeight }] =
    await Promise.all([
      p.chain.getLamports([p.payer]),
      p.chain.getTokenAmounts([payerAta, merchantAta]),
      p.chain.getPriorityFee([p.payer, payerAta, merchantAta]),
      p.chain.getLatestBlockhash(),
    ]);

  const createsMerchantAccount = merchantUsdc === null;
  const sponsor = p.sponsor;
  const rentLamports = createsMerchantAccount ? TOKEN_ACCOUNT_RENT_LAMPORTS : 0;
  const setupFeeUsdc = sponsor ? rentInUsdc(rentLamports, sponsor.solUsdPrice) : 0n;

  if ((payerUsdc ?? 0n) < p.amount + setupFeeUsdc) {
    throw new PaymentError(
      "INSUFFICIENT_USDC",
      `Not enough USDC: need ${formatUsdc(p.amount + setupFeeUsdc)}, wallet has ${formatUsdc(payerUsdc ?? 0n)}.`,
    );
  }

  const priority = sponsor ? cappedPriorityFee(priorityFee, USDC_PAYMENT_COMPUTE_UNITS, sponsor) : priorityFee;
  if (!sponsor) {
    const solNeeded = BASE_FEE_LAMPORTS + priorityFeeLamports(USDC_PAYMENT_COMPUTE_UNITS, priority) + rentLamports;
    if (payerLamports < solNeeded) {
      throw new PaymentError(
        "INSUFFICIENT_SOL",
        `Not enough SOL for network fees: need about ${(solNeeded / 1e9).toFixed(6)} SOL.`,
      );
    }
  }

  const feePayer = sponsor?.publicKey ?? p.payer;
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: USDC_PAYMENT_COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }),
  ];
  if (createsMerchantAccount) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(feePayer, merchantAta, p.merchant, p.usdcMint));
  }
  const transfer = createTransferCheckedInstruction(payerAta, p.usdcMint, merchantAta, p.payer, p.amount, USDC_DECIMALS);
  transfer.keys.push({ pubkey: p.reference, isSigner: false, isWritable: false });
  ixs.push(transfer);
  if (sponsor && setupFeeUsdc > 0n) ixs.push(rentRepayment(payerAta, p.usdcMint, p.payer, sponsor, setupFeeUsdc));

  const message = new TransactionMessage({ payerKey: feePayer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();

  return {
    transaction: new VersionedTransaction(message),
    lastValidBlockHeight,
    createsMerchantAccount,
    priorityFeeMicroLamports: priority,
    sponsored: !!sponsor,
    setupFeeUsdc,
  };
}
