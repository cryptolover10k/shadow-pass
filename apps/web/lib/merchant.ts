"use client";

/** Merchant API types + polling hook (real server state, no mock numbers). */
import { useCallback, useEffect, useRef, useState } from "react";
import { MERCHANT_URL } from "./config";

export interface MerchantStats {
  payTo: string;
  pool: string;
  network: string;
  denominationStroops: string;
  requests: number;
  validProofs: number;
  reusedBlocked: number;
  waiting: number;
  waitingStroops: string;
  earnedSettledStroops: string;
  earnedSettled: string;
  batches: number;
  lastVerifyMs: number | null;
  payer: "unknown";
}

export interface SettlementBatch {
  txHash: string;
  count: number;
  amountStroops: string;
  at: string;
  nullifierHashes: string[];
  feeStroops?: string;
}

export interface SettleResponse {
  batches: SettlementBatch[];
  settled: number;
  dropped: { nullifierHash: string; reason: string }[];
  waiting: number;
  stats: MerchantStats;
}

export async function fetchMerchantStats(): Promise<MerchantStats> {
  const res = await fetch(`${MERCHANT_URL}/__shadowpass/stats`, { cache: "no-store" });
  if (!res.ok) throw new Error(`merchant stats: HTTP ${res.status}`);
  return (await res.json()) as MerchantStats;
}

export async function fetchMerchantBatches(): Promise<SettlementBatch[]> {
  const res = await fetch(`${MERCHANT_URL}/__shadowpass/batches`, { cache: "no-store" });
  if (!res.ok) throw new Error(`merchant batches: HTTP ${res.status}`);
  const body = (await res.json()) as { batches: SettlementBatch[] };
  return body.batches;
}

export async function settleNow(): Promise<SettleResponse> {
  const res = await fetch(`${MERCHANT_URL}/__shadowpass/settle`, {
    method: "POST",
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as SettleResponse & {
    error?: string;
    message?: string;
  };
  if (!res.ok) throw new Error(body.message ?? body.error ?? `settle: HTTP ${res.status}`);
  return body;
}

/**
 * Poll merchant stats (+ optionally batches) every `intervalMs`.
 *
 * The public demo merchant runs on a free-tier host that spins down when
 * idle, so the first fetch after a quiet spell can take up to a minute
 * while the instance wakes. `waking` is true while we have never yet
 * reached the merchant and the first attempts are slow/failing — pages
 * show an honest "waking the demo merchant…" note instead of an error,
 * and polling keeps retrying until it answers.
 */
export function useMerchant(intervalMs = 5000, withBatches = false) {
  const [stats, setStats] = useState<MerchantStats | null>(null);
  const [batches, setBatches] = useState<SettlementBatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [waking, setWaking] = useState(false);
  const alive = useRef(true);
  const everReached = useRef(false);
  const startedAt = useRef(Date.now());

  const refresh = useCallback(async () => {
    try {
      const [s, b] = await Promise.all([
        fetchMerchantStats(),
        withBatches ? fetchMerchantBatches() : Promise.resolve(null),
      ]);
      if (!alive.current) return;
      everReached.current = true;
      setWaking(false);
      setStats(s);
      if (b) setBatches(b);
      setError(null);
    } catch (err) {
      if (!alive.current) return;
      if (!everReached.current) setWaking(true);
      setError(
        err instanceof Error
          ? `Can't reach the demo merchant at ${MERCHANT_URL} (${err.message}). Is it running?`
          : `Can't reach the demo merchant at ${MERCHANT_URL}. Is it running?`,
      );
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [withBatches]);

  useEffect(() => {
    alive.current = true;
    startedAt.current = Date.now();
    // Wake-up ping: hitting /health starts a spun-down free-tier instance
    // booting while the stats poll retries. Fire and forget.
    void fetch(`${MERCHANT_URL}/health`, { cache: "no-store" }).catch(() => {});
    // If the first stats fetch is still pending after 2.5s, the merchant
    // is almost certainly cold-starting — say so instead of spinning.
    const wakeTimer = setTimeout(() => {
      if (alive.current && !everReached.current) setWaking(true);
    }, 2500);
    void refresh();
    const id = setInterval(() => void refresh(), intervalMs);
    return () => {
      alive.current = false;
      clearTimeout(wakeTimer);
      clearInterval(id);
    };
  }, [refresh, intervalMs]);

  return { stats, batches, error, loading, waking, refresh };
}
