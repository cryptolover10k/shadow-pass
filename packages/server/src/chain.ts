/**
 * Chain access the server needs, behind an interface so tests can inject a
 * fake and the middleware stays transport-agnostic.
 */
import {
  PoolCallError,
  PoolClient,
  redeemBatchArgs,
  type RedeemItem,
  type TransactionSigner,
} from "@shadowpass/client";

export interface PoolChain {
  isKnownRoot(rootHex: string): Promise<boolean>;
  isSpent(nullifierHashHex: string): Promise<boolean>;
  /** Submit redeem_batch for 1..3 items; resolves with tx hash + fee. */
  redeemBatch(items: RedeemItem[]): Promise<{ hash: string; feeStroops?: string }>;
  /**
   * Simulate redeem_batch without submitting. Resolves null when the batch
   * would succeed, or an error description when it would fail. Used to find
   * the bad item in a failed batch.
   */
  simulateRedeem(items: RedeemItem[]): Promise<string | null>;
}

export interface StellarPoolChainOptions {
  poolId: string;
  payTo: string;
  settler: TransactionSigner;
  rpcUrl?: string;
  networkPassphrase?: string;
}

export class StellarPoolChain implements PoolChain {
  readonly pool: PoolClient;
  private readonly payTo: string;
  private readonly settler: TransactionSigner;

  constructor(opts: StellarPoolChainOptions) {
    this.payTo = opts.payTo;
    this.settler = opts.settler;
    this.pool = new PoolClient({
      poolId: opts.poolId,
      simulationSource: opts.payTo,
      ...(opts.rpcUrl ? { rpcUrl: opts.rpcUrl } : {}),
      ...(opts.networkPassphrase ? { networkPassphrase: opts.networkPassphrase } : {}),
    });
  }

  isKnownRoot(rootHex: string): Promise<boolean> {
    return this.pool.isKnownRoot(rootHex);
  }
  isSpent(nullifierHashHex: string): Promise<boolean> {
    return this.pool.isSpent(nullifierHashHex);
  }
  async redeemBatch(items: RedeemItem[]): Promise<{ hash: string; feeStroops?: string }> {
    const tx = await this.pool.redeemBatch(this.settler, this.payTo, items);
    const out: { hash: string; feeStroops?: string } = { hash: tx.hash };
    if (tx.feeCharged) out.feeStroops = tx.feeCharged;
    return out;
  }
  async simulateRedeem(items: RedeemItem[]): Promise<string | null> {
    try {
      await this.pool.view("redeem_batch", redeemBatchArgs(this.payTo, items), this.payTo);
      return null;
    } catch (err) {
      if (err instanceof PoolCallError) return err.contractError ?? err.message;
      return err instanceof Error ? err.message : String(err);
    }
  }
}
