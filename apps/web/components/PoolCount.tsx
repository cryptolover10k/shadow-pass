"use client";

/** Live privacy-pool size from the pool contract (deposits − redeemed). */
import { useWallet } from "./WalletProvider";
import { formatCount } from "@/lib/format";

export function PoolCount() {
  const { poolStats } = useWallet();
  if (!poolStats) return <span>…</span>;
  return <span>{formatCount(poolStats.unspentInPool)}</span>;
}
