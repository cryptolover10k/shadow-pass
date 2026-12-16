/**
 * Recorded testnet evidence from deployments/testnet.json (repo root) —
 * real transaction hashes from Phases 1-4, shown on the chain/landing
 * screens. Live numbers (pool stats, merchant batches) are fetched from
 * the chain/merchant at runtime; this file only carries history.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
import deployments from "../../../deployments/testnet.json";

export interface NormalTrailTx {
  hash: string;
  ledger: number;
  at: string;
}

const d = deployments as unknown as {
  pool: { contractId: string; token: string; denomination: string; depth: number };
  sdkE2e: {
    merchant: string;
    agent: string;
    depositTickets: number;
    depositTx: string;
    settleBatchTxs: string[];
    ranAt: string;
  };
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
export const SDK_E2E = d.sdkE2e;
export const NORMAL_TRAIL = d.normalTrail ?? null;
