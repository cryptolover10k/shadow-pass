/**
 * FIX 3: /health must answer while the boot settle of restored proofs is
 * running (Render health check + web wake-up ping), reporting the settling
 * state; only paid /ask is gated. Chain faked at the PoolChain seam.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { FileProofQueueStore, ProofQueue, type PoolChain } from "@shadowpass/server";
import { createMerchantApp } from "../src/app.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

test("health answers during boot settle with settling flag; unpaid /ask still 402", async (t) => {
  const merchantKeypair = Keypair.random();
  const payTo = merchantKeypair.publicKey();

  // Queue left by a previous process: one honoured, unsettled proof.
  const dir = mkdtempSync(join(tmpdir(), "shadowpass-merchant-boot-"));
  const queueFile = join(dir, "merchant-queue.json");
  const queue = new ProofQueue(new FileProofQueueStore(queueFile));
  queue.enqueue({
    id: "q_restored",
    nullifierHash: "11".repeat(32),
    root: "aa".repeat(32),
    requestHash: "bb".repeat(32),
    proof: { a: "00".repeat(64), b: "00".repeat(128), c: "00".repeat(64) },
    proofHash: "cc".repeat(32),
    merchant: payTo,
    amountStroops: "1000000",
    receivedAt: new Date().toISOString(),
    status: "pending",
  });

  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chain: PoolChain = {
    isKnownRoot: async () => true,
    isSpent: async () => false,
    redeemBatch: async () => {
      await gate;
      return { hash: "ee".repeat(32) };
    },
    simulateRedeem: async () => null,
  };

  const { app, pay } = createMerchantApp({
    merchantKeypair,
    poolId: "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2",
    asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    vkPath: join(root, "circuits/artifacts/verification_key.json"),
    queueFile,
    price: "0.1",
    settleThreshold: 3,
    settleIntervalMs: 60_000,
    chain,
  });
  const server = app.listen(0);
  t.after(() => {
    server.closeAllConnections();
    server.close();
    pay.close();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const health = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
  assert.equal(health.ok, true);
  assert.equal(health.bootSettling, true);
  assert.equal(health.settling, true);
  assert.equal(health.waiting, 1);

  const unpaid = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: "hi" }),
  });
  assert.equal(unpaid.status, 402);

  release();
  const boot = await pay.bootSettled;
  assert.equal(boot.restored, 1);
  assert.equal(boot.settled, 1);

  const healthAfter = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
  assert.equal(healthAfter.ok, true);
  assert.equal(healthAfter.bootSettling, false);
  assert.equal(healthAfter.waiting, 0);
});
