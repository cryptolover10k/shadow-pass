/**
 * Start the Private Health AI demo merchant.
 *
 * Merchant keypair precedence (see config.ts): MERCHANT_SEED_HEX env
 * (hex or base64 32-byte seed — Render blueprint generateValue mints the
 * base64 form, so nobody pastes a secret), then MERCHANT_SECRET env, then
 * `.local/merchant.env` (created + friendbot-funded on first run, testnet
 * only, mode 600). The seed/secret is never logged; the public address is.
 *
 * On boot the merchant account is friendbot-funded if it does not exist on
 * testnet yet (idempotent), so a fresh Render deploy with a generated seed
 * works with zero manual steps. Native XLM needs no trustline.
 */
import { join } from "node:path";
import { ensureTestnetKeypair, findRepoRoot } from "@shadowpass/client/node";
import { createMerchantApp, defaultMerchantConfig } from "./app.js";
import { ensureMerchantFunded, resolveMerchantKeypair } from "./config.js";

const root = findRepoRoot();
const port = Number(process.env.PORT ?? 4021);

const { keypair: merchantKeypair, source } = await resolveMerchantKeypair(
  process.env,
  async () =>
    (
      await ensureTestnetKeypair(
        process.env.MERCHANT_ENV_FILE ?? join(root, ".local/merchant.env"),
        "MERCHANT_SECRET",
      )
    ).keypair,
);

console.log(`merchant key source: ${source}`);
console.log(`merchant address (payTo): ${merchantKeypair.publicKey()}`);

try {
  const funded = await ensureMerchantFunded(merchantKeypair.publicKey(), {
    ...(process.env.STELLAR_HORIZON_URL
      ? { horizonUrl: process.env.STELLAR_HORIZON_URL }
      : {}),
    log: (msg) => console.log(`[merchant] ${msg}`),
  });
  console.log(
    funded.fundedNow
      ? "merchant account created + funded by friendbot (testnet)"
      : "merchant account already exists on testnet",
  );
} catch (err) {
  // Still serve: /health + stats work, and funding is retried next boot.
  // Settlement will fail until the account exists, so say so loudly.
  console.error(
    `WARNING: could not confirm merchant account funding on testnet: ${
      err instanceof Error ? err.message : err
    }. Settlement will fail until the account is funded.`,
  );
}

const config = defaultMerchantConfig(merchantKeypair);
// Creating the app loads the proof queue, reserves restored nullifiers and
// starts settling any restored proofs immediately. Listening (below) does
// not wait for that settle: /health answers during it, paid /ask waits a
// bounded time, and a failed attempt leaves proofs queued for the 60s
// sweep with the reason logged by the SDK.
const { app, pay } = createMerchantApp(config);
void pay.bootSettled.then((boot) => {
  if (boot.restored > 0)
    console.log(
      `boot settle: restored=${boot.restored} settled=${boot.settled} ` +
        `dropped=${boot.dropped.length} waiting=${boot.waiting}` +
        (boot.error ? ` error=${boot.error} (proofs kept queued for sweep)` : ""),
    );
});

// Warm the proof verifier before accepting traffic: the first production
// proof check measured 4,994ms cold vs ~13ms warm.
const warmMs = await pay.warmUp();
console.log(`proof verifier warmed up in ${warmMs}ms`);

// Bind 0.0.0.0:$PORT — required by Render (and harmless locally).
app.listen(port, "0.0.0.0", () => {
  console.log(`Private Health AI merchant on http://0.0.0.0:${port}`);
  console.log(`  payTo (merchant): ${merchantKeypair.publicKey()}`);
  console.log(`  pool:             ${config.poolId}`);
  console.log(`  price:            ${config.price ?? "0.1"} XLM per question (shadow-pass ticket)`);
  console.log(
    `  auto-settle:      threshold=${config.settleThreshold ?? 0} intervalMs=${config.settleIntervalMs ?? 0}`,
  );
  console.log(`  health:           http://0.0.0.0:${port}/health`);
  console.log(`  stats:            http://0.0.0.0:${port}/__shadowpass/stats`);
  console.log(`  waiting proofs:   ${pay.stats().waiting}`);
});
