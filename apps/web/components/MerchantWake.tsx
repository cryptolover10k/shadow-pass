"use client";

/**
 * Wake the demo merchant as soon as any page loads.
 *
 * The merchant runs on a free-tier host that spins down when idle; a cold
 * start measured 46.9s on 2026-12-17. The demo and merchant pages already
 * ping /health, but a judge usually starts on the landing page and spends
 * a minute creating a wallet and buying tickets first — pinging from the
 * root layout starts the boot during that minute, so the merchant is warm
 * by the time they ask a question. Fire and forget; renders nothing.
 */
import { useEffect } from "react";
import { MERCHANT_URL } from "@/lib/config";

export function MerchantWake() {
  useEffect(() => {
    void fetch(`${MERCHANT_URL}/health`, { cache: "no-store" }).catch(() => {});
  }, []);
  return null;
}
