"use client";

/**
 * Live privacy-pool size from the pool contract (deposits − redeemed).
 *
 * `initial` is the server-rendered value from the landing page's ISR
 * render (contract stats, at most ~60s old), so the count is present in
 * the HTML with JavaScript off and never blank. Once the browser's own
 * stats fetch lands, the live value replaces it. With neither, an
 * aria-labelled "…" skeleton shows — never a made-up number.
 */
import { useWallet } from "./WalletProvider";
import { formatCount } from "@/lib/format";

export function PoolCount({ initial = null }: { initial?: number | null }) {
  const { poolStats } = useWallet();
  const value = poolStats ? poolStats.unspentInPool : initial;
  if (value === null)
    return (
      <span role="status" aria-label="Loading unspent ticket count">
        …
      </span>
    );
  return <span>{formatCount(value)}</span>;
}
