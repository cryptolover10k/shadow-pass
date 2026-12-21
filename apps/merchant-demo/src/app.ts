/**
 * Private Health AI demo merchant: POST /ask paid with one ShadowPass ticket
 * (one ticket per question; 0.1 XLM on testnet since 2026-12-17).
 * Free endpoints: GET /, /health, /suggested-questions,
 * plus the server SDK's /__shadowpass/stats + /batches + /settle.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import express, { type Express } from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { findRepoRoot } from "@shadowpass/client/node";
import { shadowPass, type PoolChain, type ShadowPassHandler } from "@shadowpass/server";
import { KeypairSigner } from "@shadowpass/client/node";
import { DISCLAIMER, SUGGESTED_QUESTIONS, answerQuestion } from "./answers.js";
import { parseNonNegativeInt } from "./config.js";

export interface MerchantConfig {
  merchantKeypair: Keypair;
  poolId: string;
  asset: string;
  vkPath: string;
  queueFile: string;
  rpcUrl?: string;
  price?: string;
  settleThreshold?: number;
  settleIntervalMs?: number;
  /** Max ms a paid request waits for the boot settle (default 30s in SDK). */
  bootSettleTimeoutMs?: number;
  /** Injectable chain access (tests). Defaults to the real Stellar chain. */
  chain?: PoolChain;
  /** Browser origin(s) allowed by CORS (web app). Default "*". */
  webOrigin?: string | string[];
}

export function defaultMerchantConfig(merchantKeypair: Keypair): MerchantConfig {
  const root = findRepoRoot();
  const deployments = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as {
    pool: { contractId: string; token: string; denomination: string };
  };
  // Price follows the pool denomination recorded in deployments (stroops
  // -> XLM string), so a denomination change is one config change, not a
  // hunt for hard-coded "0.01"s. TICKET_PRICE env overrides.
  const denominationStroops = BigInt(deployments.pool.denomination);
  const priceFromPool = (Number(denominationStroops) / 1e7).toString();
  // deployments/testnet.json is the source of truth for the current pool.
  // A POOL_CONTRACT_ID env var that disagrees is stale (observed 2026-12-17:
  // Render redeployed new code but did not sync the Blueprint env change,
  // leaving the merchant on the previous pool at the new price) — ignore it
  // loudly unless POOL_CONTRACT_ID_FORCE=1 explicitly overrides.
  const envPool = process.env.POOL_CONTRACT_ID;
  if (envPool && envPool !== deployments.pool.contractId && process.env.POOL_CONTRACT_ID_FORCE !== "1") {
    console.warn(
      `[merchant] ignoring stale POOL_CONTRACT_ID=${envPool}; ` +
        `deployments/testnet.json pool is ${deployments.pool.contractId} ` +
        `(set POOL_CONTRACT_ID_FORCE=1 to override)`,
    );
  }
  const poolId =
    envPool && process.env.POOL_CONTRACT_ID_FORCE === "1"
      ? envPool
      : deployments.pool.contractId;
  return {
    merchantKeypair,
    poolId,
    asset: deployments.pool.token,
    vkPath: process.env.VK_PATH ?? join(root, "circuits/artifacts/verification_key.json"),
    queueFile: process.env.MERCHANT_QUEUE_FILE ?? join(root, ".local/merchant-queue.json"),
    price: process.env.TICKET_PRICE ?? priceFromPool,
    ...(process.env.STELLAR_RPC_URL ? { rpcUrl: process.env.STELLAR_RPC_URL } : {}),
    ...(process.env.WEB_ORIGIN
      ? { webOrigin: process.env.WEB_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean) }
      : {}),
    // Auto-settle defaults keep the proof-queue loss window small on
    // ephemeral hosts (Render free tier wipes the queue file on restart):
    // settle as soon as a full batch of 3 is waiting, and sweep any
    // remainder every 60s. Set either env var to 0 to disable that trigger.
    settleThreshold: parseNonNegativeInt(process.env.SETTLE_THRESHOLD, 3),
    settleIntervalMs: parseNonNegativeInt(process.env.SETTLE_INTERVAL_MS, 60_000),
    bootSettleTimeoutMs: parseNonNegativeInt(process.env.BOOT_SETTLE_TIMEOUT_MS, 30_000),
  };
}

export function createMerchantApp(config: MerchantConfig): { app: Express; pay: ShadowPassHandler } {
  const payTo = config.merchantKeypair.publicKey();
  const pay = shadowPass({
    price: config.price ?? "0.1",
    payTo,
    pool: config.poolId,
    asset: config.asset,
    network: "stellar:testnet",
    vk: config.vkPath,
    settler: new KeypairSigner(config.merchantKeypair),
    queueFile: config.queueFile,
    resourceDescription: "Private Health AI — one question, paid anonymously with a ShadowPass ticket",
    ...(config.rpcUrl ? { rpcUrl: config.rpcUrl } : {}),
    ...(config.settleThreshold ? { settleThreshold: config.settleThreshold } : {}),
    ...(config.settleIntervalMs ? { settleIntervalMs: config.settleIntervalMs } : {}),
    // Boot settle (SDK default on): restored proofs settle before new paid
    // requests are served; /health below still answers during it.
    ...(config.bootSettleTimeoutMs ? { bootSettleTimeoutMs: config.bootSettleTimeoutMs } : {}),
    ...(config.chain ? { chain: config.chain } : {}),
    ...(config.webOrigin ? { corsOrigin: config.webOrigin } : {}),
    logger: (msg) => console.log(`[merchant] ${msg}`),
    // Reject empty/missing questions before any payment is accepted, so
    // a malformed request never burns a ticket (finding #47).
    validateRequest: (req) => {
      const q = (req.body as { q?: unknown } | undefined)?.q;
      return typeof q === "string" && q.trim() !== ""
        ? null
        : { status: 400, error: "expected JSON body { q: string }" };
    },
  });

  const app = express();
  app.disable("x-powered-by");
  // Behind Render's proxy req.protocol must honour x-forwarded-proto so
  // the x402 resource URL is https:// in production, not http://.
  app.set("trust proxy", 1);

  // CORS for the web app. The paid route needs a preflight answer: browsers
  // send OPTIONS before a POST carrying the PAYMENT-SIGNATURE header, and
  // must be allowed to read PAYMENT-REQUIRED / PAYMENT-RESPONSE back.
  // Origin is configurable via WEB_ORIGIN (comma-separated); default "*"
  // for the public testnet demo.
  const allowedOrigins = config.webOrigin
    ? Array.isArray(config.webOrigin)
      ? config.webOrigin
      : [config.webOrigin]
    : null;
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (!allowedOrigins) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    } else if (origin && allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, payment-signature, x-payment");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "payment-required, payment-response, x-payment-response",
    );
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/", (_req, res) => {
    res.json({
      name: "Private Health AI (ShadowPass demo merchant)",
      paidEndpoint: `POST /ask { q: string } — ${config.price ?? "0.1"} XLM ticket, scheme shadow-pass`,
      suggestedQuestions: "/suggested-questions",
      stats: "/__shadowpass/stats",
      disclaimer: DISCLAIMER,
    });
  });
  // Health answers even while the boot settle of restored proofs runs
  // (Render health check + web wake-up ping must not wait on settlement);
  // `settling`/`waiting` say what is happening. Only paid /ask is gated.
  app.get("/health", (_req, res) => {
    const s = pay.stats();
    res.json({
      ok: true,
      payTo,
      pool: config.poolId,
      settling: s.settling,
      bootSettling: s.bootSettling,
      waiting: s.waiting,
    });
  });
  app.get("/suggested-questions", (_req, res) =>
    res.json({ questions: SUGGESTED_QUESTIONS, disclaimer: DISCLAIMER }),
  );

  app.use(pay.router);
  // Paid route. No body parser before `pay`: it reads the raw body itself
  // (the proof binds to those exact bytes) and populates req.body.
  app.post("/ask", pay, (req, res) => {
    const q = (req.body as { q?: unknown } | undefined)?.q;
    // validateRequest already rejected this before payment; kept as
    // defence in depth.
    if (typeof q !== "string" || q.trim() === "") {
      res.status(400).json({ error: "expected JSON body { q: string }", disclaimer: DISCLAIMER });
      return;
    }
    res.json({ answer: answerQuestion(q), disclaimer: DISCLAIMER });
  });

  return { app, pay };
}
