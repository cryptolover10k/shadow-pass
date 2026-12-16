/**
 * Private Health AI demo merchant: POST /ask paid with one ShadowPass ticket
 * (0.01 XLM on testnet). Free endpoints: GET /, /health, /suggested-questions,
 * plus the server SDK's /__shadowpass/stats + /batches + /settle.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import express, { type Express } from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { findRepoRoot } from "@shadowpass/client/node";
import { shadowPass, type ShadowPassHandler } from "@shadowpass/server";
import { KeypairSigner } from "@shadowpass/client/node";
import { DISCLAIMER, SUGGESTED_QUESTIONS, answerQuestion } from "./answers.js";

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
}

export function defaultMerchantConfig(merchantKeypair: Keypair): MerchantConfig {
  const root = findRepoRoot();
  const deployments = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as {
    pool: { contractId: string; token: string };
  };
  return {
    merchantKeypair,
    poolId: process.env.POOL_CONTRACT_ID ?? deployments.pool.contractId,
    asset: deployments.pool.token,
    vkPath: process.env.VK_PATH ?? join(root, "circuits/artifacts/verification_key.json"),
    queueFile: process.env.MERCHANT_QUEUE_FILE ?? join(root, ".local/merchant-queue.json"),
    ...(process.env.STELLAR_RPC_URL ? { rpcUrl: process.env.STELLAR_RPC_URL } : {}),
  };
}

export function createMerchantApp(config: MerchantConfig): { app: Express; pay: ShadowPassHandler } {
  const payTo = config.merchantKeypair.publicKey();
  const pay = shadowPass({
    price: config.price ?? "0.01",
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
    logger: (msg) => console.log(`[merchant] ${msg}`),
  });

  const app = express();
  app.disable("x-powered-by");

  app.get("/", (_req, res) => {
    res.json({
      name: "Private Health AI (ShadowPass demo merchant)",
      paidEndpoint: "POST /ask { q: string } — 0.01 XLM ticket, scheme shadow-pass",
      suggestedQuestions: "/suggested-questions",
      stats: "/__shadowpass/stats",
      disclaimer: DISCLAIMER,
    });
  });
  app.get("/health", (_req, res) => res.json({ ok: true, payTo, pool: config.poolId }));
  app.get("/suggested-questions", (_req, res) =>
    res.json({ questions: SUGGESTED_QUESTIONS, disclaimer: DISCLAIMER }),
  );

  app.use(pay.router);
  // Paid route. No body parser before `pay`: it reads the raw body itself
  // (the proof binds to those exact bytes) and populates req.body.
  app.post("/ask", pay, (req, res) => {
    const q = (req.body as { q?: unknown } | undefined)?.q;
    if (typeof q !== "string" || q.trim() === "") {
      res.status(400).json({ error: "expected JSON body { q: string }", disclaimer: DISCLAIMER });
      return;
    }
    res.json({ answer: answerQuestion(q), disclaimer: DISCLAIMER });
  });

  return { app, pay };
}
