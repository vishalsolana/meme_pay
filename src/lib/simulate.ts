import type { Connection, VersionedTransaction } from "@solana/web3.js";

export interface SimulationReport {
  ok: boolean;
  error: unknown;
  unitsConsumed: number | undefined;
  logs: string[];
}

/** Dry run: execute the unsigned transaction against the current chain state without sending it. */
export async function simulate(conn: Connection, tx: VersionedTransaction): Promise<SimulationReport> {
  const { value } = await conn.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  return { ok: value.err === null, error: value.err, unitsConsumed: value.unitsConsumed, logs: value.logs ?? [] };
}
