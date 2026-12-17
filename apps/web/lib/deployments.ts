/**
 * Recorded testnet evidence from deployments/testnet.json (repo root) —
 * real transaction hashes, shown on the chain/landing screens and always
 * labelled recorded with their date. Live numbers (pool stats, merchant
 * batches) are fetched from the chain/merchant at runtime; recorded rows
 * are the fallback when the merchant is asleep/unreachable, never
 * presented as live.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
import deployments from "../../../deployments/testnet.json";

export interface NormalTrailTx {
  hash: string;
  ledger: number;
  at: string;
}

export interface CurrentPoolEvidence {
  pool: string;
  denominationStroops: string;
  merchant: string;
  merchantApi: string;
  wallet: string;
  depositTickets: number;
  depositTx: string;
  depositAt: string;
  settlementTx: string;
  settlementAt: string;
  settlementCount: number;
  settlementAmountStroops: string;
  ranAt: string;
}

export interface HistorySdkE2e {
  merchant: string;
  agent: string;
  depositTickets: number;
  depositTx: string;
  settleBatchTxs: string[];
  ranAt: string;
}

const d = deployments as unknown as {
  pool: { contractId: string; token: string; denomination: string; depth: number };
  currentPoolEvidence?: CurrentPoolEvidence;
  history?: { sdkE2e?: HistorySdkE2e };
  /** Pre-FIX-1 location of the previous pool's SDK run. */
  sdkE2e?: HistorySdkE2e;
  normalTrail?: {
    from: string;
    to: string;
    amountStroops: string;
    note: string;
    txs: NormalTrailTx[];
    ranAt: string;
  };
};

export const POOL_DEPLOYMENT = d.pool;
/** Recorded deposit + settlement on the current pool (FIX 1 flow). */
export const CURRENT_POOL_EVIDENCE = d.currentPoolEvidence ?? null;
/** Previous (0.01 XLM) pool's recorded SDK run — history only. */
export const HISTORY_SDK_E2E = d.history?.sdkE2e ?? d.sdkE2e ?? null;
export const NORMAL_TRAIL = d.normalTrail ?? null;
