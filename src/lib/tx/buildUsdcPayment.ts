import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { ChainReader } from "../chain";
import { PaymentError } from "../errors";
import { USDC_DECIMALS, formatUsdc } from "../amount";

/** Rent for a new token account (165 bytes), paid by the customer only if the merchant has no USDC account yet. */
export const TOKEN_ACCOUNT_RENT_LAMPORTS = 2_039_280;
const BASE_FEE_LAMPORTS = 5_000;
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
}

export interface BuiltTransaction {
  transaction: VersionedTransaction;
  lastValidBlockHeight: number;
  /** True if the transaction also creates the merchant's USDC account. */
  createsMerchantAccount: boolean;
  priorityFeeMicroLamports: number;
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

  if ((payerUsdc ?? 0n) < p.amount) {
    throw new PaymentError(
      "INSUFFICIENT_USDC",
      `Not enough USDC: need ${formatUsdc(p.amount)}, wallet has ${formatUsdc(payerUsdc ?? 0n)}.`,
    );
  }

  const createsMerchantAccount = merchantUsdc === null;
  const solNeeded =
    BASE_FEE_LAMPORTS +
    priorityFeeLamports(USDC_PAYMENT_COMPUTE_UNITS, priorityFee) +
    (createsMerchantAccount ? TOKEN_ACCOUNT_RENT_LAMPORTS : 0);
  if (payerLamports < solNeeded) {
    throw new PaymentError(
      "INSUFFICIENT_SOL",
      `Not enough SOL for network fees: need about ${(solNeeded / 1e9).toFixed(6)} SOL.`,
    );
  }

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: USDC_PAYMENT_COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priorityFee }),
  ];
  if (createsMerchantAccount) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(p.payer, merchantAta, p.merchant, p.usdcMint));
  }
  const transfer = createTransferCheckedInstruction(payerAta, p.usdcMint, merchantAta, p.payer, p.amount, USDC_DECIMALS);
  transfer.keys.push({ pubkey: p.reference, isSigner: false, isWritable: false });
  ixs.push(transfer);

  const message = new TransactionMessage({ payerKey: p.payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();

  return {
    transaction: new VersionedTransaction(message),
    lastValidBlockHeight,
    createsMerchantAccount,
    priorityFeeMicroLamports: priorityFee,
  };
}
