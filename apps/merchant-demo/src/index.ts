/**
 * Start the Private Health AI demo merchant.
 *
 * Merchant keypair: `MERCHANT_SECRET` env var if set, otherwise
 * `.local/merchant.env` (created + friendbot-funded on first run, testnet
 * only, mode 600, never logged). See .env.example.
 */
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ensureTestnetKeypair, findRepoRoot } from "@shadowpass/client/node";
import { createMerchantApp, defaultMerchantConfig } from "./app.js";

const root = findRepoRoot();
const port = Number(process.env.PORT ?? 4021);

const merchantKeypair = process.env.MERCHANT_SECRET
  ? Keypair.fromSecret(process.env.MERCHANT_SECRET)
  : (
      await ensureTestnetKeypair(
        process.env.MERCHANT_ENV_FILE ?? join(root, ".local/merchant.env"),
        "MERCHANT_SECRET",
      )
    ).keypair;

const config = defaultMerchantConfig(merchantKeypair);
const { app, pay } = createMerchantApp(config);

app.listen(port, () => {
  console.log(`Private Health AI merchant on http://127.0.0.1:${port}`);
  console.log(`  payTo (merchant): ${merchantKeypair.publicKey()}`);
  console.log(`  pool:             ${config.poolId}`);
  console.log(`  price:            0.01 XLM per question (shadow-pass ticket)`);
  console.log(`  stats:            http://127.0.0.1:${port}/__shadowpass/stats`);
  console.log(`  waiting proofs:   ${pay.stats().waiting}`);
});
