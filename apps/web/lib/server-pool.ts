/**
 * Server-side pool stats for the landing page (FIX 5 polish).
 *
 * The landing page is a server component; it reads the pool's `stats()`
 * via Soroban RPC simulation at render time (ISR, revalidated every
 * 60s — see app/page.tsx) so the unspent-ticket count is in the HTML
 * even with JavaScript off, instead of a loading placeholder. The
 * client component then refreshes it live from the browser. If the RPC
 * read fails or times out this returns null and the page falls back to
 * the "…" skeleton — never a made-up number.
 *
 * Server-only: imported solely from app/page.tsx. The simulation source
 * is the public demo-merchant address (read-only simulation; nothing is
 * signed or submitted).
 */
import {
  Account,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { MERCHANT_ADDRESS, NETWORK_PASSPHRASE, POOL_ID, RPC_URL } from "./config";

export async function fetchUnspentTicketsServer(): Promise<number | null> {
  try {
    const server = new rpc.Server(RPC_URL);
    // Sequence number is irrelevant for simulation; a dummy account
    // avoids an extra getAccount round-trip.
    const tx = new TransactionBuilder(new Account(MERCHANT_ADDRESS, "0"), {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE || Networks.TESTNET,
    })
      .addOperation(new Contract(POOL_ID).call("stats"))
      .setTimeout(30)
      .build();
    const sim = await Promise.race([
      server.simulateTransaction(tx),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("pool stats simulation timed out")), 5_000),
      ),
    ]);
    if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) return null;
    const raw = scValToNative(sim.result.retval) as Record<string, unknown>;
    const unspent = Number(raw.total_deposits) - Number(raw.total_redeemed);
    return Number.isFinite(unspent) && unspent >= 0 ? unspent : null;
  } catch {
    return null;
  }
}
