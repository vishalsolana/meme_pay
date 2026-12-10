/**
 * Meme Pay's gas wallet: pays customers' network fees. Run these ON THE SERVER.
 *
 *   npm run gas-wallet -- create /home/memepay/gas-wallet.json   make a new keypair file (chmod 600)
 *   npm run gas-wallet -- status                                 address, SOL and USDC balance
 *   npm run gas-wallet -- init                                   open its USDC account (once, ~0.002 SOL)
 *
 * The keypair file is the wallet's private key. Never commit it, paste it in chat, or copy it off the server.
 * Keep only a small amount of SOL in it (e.g. 0.1–0.5 SOL) and top it up when /admin says it's low.
 */
import "dotenv/config";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";

process.env.APP_URL ??= "http://localhost";
process.env.DATABASE_URL ??= "unused-by-this-script";

const [command, arg] = process.argv.slice(2);

if (command === "create") {
  if (!arg) {
    console.error("Usage: npm run gas-wallet -- create <path/to/gas-wallet.json>");
    process.exit(1);
  }
  const path = resolve(arg);
  if (existsSync(path)) {
    console.error(`${path} already exists. Refusing to overwrite a wallet (it may hold funds).`);
    process.exit(1);
  }
  const kp = Keypair.generate();
  writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600, flag: "wx" });
  console.log(`Created ${path} (readable by this user only).`);
  console.log(`Gas wallet address: ${kp.publicKey.toBase58()}`);
  console.log("\nNext:");
  console.log(`  1. Add to .env:  GAS_WALLET_KEYPAIR_PATH=${path}`);
  console.log("  2. Send 0.1–0.5 SOL to the address above.");
  console.log("  3. npm run gas-wallet -- init");
  process.exit(0);
}

const { getConfig } = await import("../src/lib/config.ts");
const { getConnection, createChainReader } = await import("../src/lib/chain.ts");
const { gasWalletStatus } = await import("../src/lib/gasWallet.ts");

const cfg = getConfig();
const status = await gasWalletStatus(createChainReader());
if (!status.configured) {
  console.error(`Gas wallet not usable: ${status.error}`);
  process.exit(1);
}

if (command === "status") {
  console.log(`Address:  ${status.address}`);
  console.log(`SOL:      ${status.sol}  (sponsoring pauses below ${status.minSol})`);
  console.log(`USDC:     ${status.usdc === null ? "no USDC account yet: run `npm run gas-wallet -- init`" : status.usdc}`);
  console.log(`Active:   ${status.active ? "yes, customers pay no network fee" : "NO, customers pay their own fees"}`);
} else if (command === "init") {
  if (status.usdc !== null) {
    console.log("USDC account already exists. Nothing to do.");
    process.exit(0);
  }
  const { readFileSync } = await import("node:fs");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(cfg.GAS_WALLET_KEYPAIR_PATH, "utf8"))));
  const mint = new PublicKey(cfg.USDC_MINT);
  const ata = getAssociatedTokenAddressSync(mint, kp.publicKey);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, ata, kp.publicKey, mint));
  const sig = await sendAndConfirmTransaction(getConnection(), tx, [kp], { commitment: "confirmed" });
  console.log(`USDC account ${ata.toBase58()} created. Transaction: ${sig}`);
} else {
  console.error("Usage: npm run gas-wallet -- create <path> | status | init");
  process.exit(1);
}
