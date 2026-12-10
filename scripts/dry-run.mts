/**
 * Dry run: build the exact payment transaction for a real wallet and simulate it on
 * the configured cluster. Nothing is signed or sent. No database needed.
 *
 *   npm run dry-run -- --payer <CUSTOMER_WALLET> --merchant <MERCHANT_WALLET> --amount 0.50
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { Keypair, PublicKey } from "@solana/web3.js";

process.env.APP_URL ??= "http://localhost";
process.env.DATABASE_URL ??= "unused-by-dry-run";

const { getConfig } = await import("../src/lib/config.ts");
const { createChainReader, getConnection } = await import("../src/lib/chain.ts");
const { buildUsdcPaymentTx } = await import("../src/lib/tx/buildUsdcPayment.ts");
const { simulate } = await import("../src/lib/simulate.ts");
const { parseUsdcAmount } = await import("../src/lib/amount.ts");
const { PaymentError } = await import("../src/lib/errors.ts");

const { values } = parseArgs({
  options: { payer: { type: "string" }, merchant: { type: "string" }, amount: { type: "string", default: "0.10" } },
});
if (!values.payer || !values.merchant) {
  console.error("Usage: npm run dry-run -- --payer <WALLET> --merchant <WALLET> [--amount 0.10]");
  process.exit(1);
}

const cfg = getConfig();
console.log(`Cluster: ${cfg.SOLANA_CLUSTER}   RPC: ${new URL(cfg.SOLANA_RPC_URL).host}`);

try {
  const built = await buildUsdcPaymentTx({
    payer: new PublicKey(values.payer),
    merchant: new PublicKey(values.merchant),
    usdcMint: new PublicKey(cfg.USDC_MINT),
    amount: parseUsdcAmount(values.amount!),
    reference: Keypair.generate().publicKey,
    chain: createChainReader(),
  });
  console.log(`Built v0 transaction: ${built.transaction.serialize().length} bytes (limit 1232)`);
  console.log(`Creates merchant USDC account: ${built.createsMerchantAccount}`);
  console.log(`Priority fee: ${built.priorityFeeMicroLamports} micro-lamports/CU`);

  const report = await simulate(getConnection(), built.transaction);
  console.log(`\nSimulation: ${report.ok ? "SUCCESS ✅" : "FAILED ❌"}   compute units: ${report.unitsConsumed}`);
  if (!report.ok) console.log("Error:", JSON.stringify(report.error));
  console.log(report.logs.map((l) => "  " + l).join("\n"));
  process.exit(report.ok ? 0 : 2);
} catch (e) {
  if (e instanceof PaymentError) {
    console.error(`Rejected before simulation (${e.code}): ${e.message}`);
    process.exit(2);
  }
  throw e;
}
