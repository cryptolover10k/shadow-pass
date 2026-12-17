/**
 * Boot settle (FIX 3): a merchant that restarts with proofs still in its
 * queue — honoured by the previous process, not yet settled on-chain —
 * must reserve those nullifiers immediately and settle the proofs before
 * serving new paid requests, so a served-but-unsettled ticket cannot be
 * served twice after a restart. Chain access is faked at the PoolChain
 * seam, as in middleware.test.ts; the queue is a real file store so the
 * "restart" is a second handler over the same queue file.
 *
 * Honest scope: this only helps when the queue file survives the restart
 * (process restart, local run, persistent disk). On an ephemeral
 * filesystem that is wiped (Render free tier /tmp) there is nothing to
 * restore — see docs/deploy-report.md.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import {
  base64DecodeJson,
  base64EncodeJson,
  be32,
  initPoseidon,
  requestHash,
  type PaymentRequired,
} from "@shadowpass/client";
import { KeypairSigner } from "@shadowpass/client/node";
import {
  FileProofQueueStore,
  ProofQueue,
  shadowPass,
  type PoolChain,
  type QueuedProof,
  type ShadowPassHandler,
} from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const POOL = "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";
const ASSET = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const VK_PATH = join(root, "circuits/artifacts/verification_key.json");

function queuedItem(byte: string, payTo: string): QueuedProof {
  return {
    id: `q_restored_${byte}`,
    nullifierHash: byte.repeat(32),
    root: "aa".repeat(32),
    requestHash: "bb".repeat(32),
    proof: { a: "00".repeat(64), b: "00".repeat(128), c: "00".repeat(64) },
    proofHash: "cc".repeat(32),
    merchant: payTo,
    amountStroops: "100000",
    receivedAt: new Date().toISOString(),
    status: "pending",
  };
}

/** Write a queue file as a previous process would have left it. */
function seedQueueFile(payTo: string, bytes: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "shadowpass-boot-"));
  const path = join(dir, "merchant-queue.json");
  const queue = new ProofQueue(new FileProofQueueStore(path));
  for (const b of bytes) queue.enqueue(queuedItem(b, payTo));
  return path;
}

interface FakeChain extends PoolChain {
  batches: string[][];
  releaseRedeem: () => void;
}

function fakeChain(opts: { holdRedeem?: boolean; redeemError?: string } = {}): FakeChain {
  const batches: string[][] = [];
  let release = () => {};
  const gate = opts.holdRedeem
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : Promise.resolve();
  return {
    batches,
    releaseRedeem: () => release(),
    isKnownRoot: async () => true,
    isSpent: async () => false,
    redeemBatch: async (items) => {
      await gate;
      if (opts.redeemError) throw new Error(opts.redeemError);
      batches.push(items.map((i) => i.nullifierHash));
      return { hash: "ee".repeat(32), feeStroops: "87179" };
    },
    // Every item simulates fine, so a redeem failure is a submission/RPC
    // failure: items must stay pending, not be dropped.
    simulateRedeem: async () => null,
  };
}

function makeHandler(
  payTo: string,
  merchant: Keypair,
  queueFile: string,
  chain: PoolChain,
  logs: string[],
  extra: { bootSettleTimeoutMs?: number } = {},
): ShadowPassHandler {
  return shadowPass({
    price: "0.01",
    payTo,
    pool: POOL,
    asset: ASSET,
    network: "stellar:testnet",
    vk: VK_PATH,
    settler: new KeypairSigner(merchant),
    queueFile,
    chain,
    logger: (msg) => logs.push(msg),
    ...extra,
  });
}

async function serve(t: { after: (fn: () => void) => void }, pay: ShadowPassHandler) {
  const app = express();
  app.use(pay.router);
  app.post("/ask", pay, (_req, res) => res.json({ answer: "ok" }));
  const server = app.listen(0);
  t.after(() => {
    server.closeAllConnections();
    server.close();
    pay.close();
  });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** A structurally valid payment header (dummy proof: verifies false). */
function paymentHeader(nullifierByte: string, body: string): string {
  const vk = JSON.parse(readFileSync(VK_PATH, "utf8"));
  return base64EncodeJson({
    x402Version: 2,
    payload: {
      proof: {
        pi_a: vk.vk_alpha_1,
        pi_b: vk.vk_beta_2,
        pi_c: vk.vk_delta_2,
        protocol: "groth16",
        curve: "bn128",
      },
      root: "aa".repeat(32),
      nullifierHash: nullifierByte.repeat(32),
      requestHash: be32(requestHash("POST", "/ask", body)),
    },
  });
}

async function paidAsk(base: string, nullifierByte: string) {
  const body = JSON.stringify({ q: "hi" });
  return fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": paymentHeader(nullifierByte, body) },
    body,
  });
}

test("restart mid-queue: restored nullifiers reserved, proofs settled before new paid requests", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();
  // Previous process honoured 2 proofs and died before settling.
  const queueFile = seedQueueFile(payTo, ["11", "22"]);
  const chain = fakeChain({ holdRedeem: true });
  const logs: string[] = [];
  const pay = makeHandler(payTo, merchant, queueFile, chain, logs);
  const base = await serve(t, pay);

  assert.equal(pay.stats().bootSettling, true);
  assert.equal(pay.stats().settling, true);
  assert.equal(pay.stats().waiting, 2);

  // Unpaid challenge is not gated by the boot settle.
  const unpaid = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: "hi" }),
  });
  assert.equal(unpaid.status, 402);

  // A new paid request waits for the boot settle instead of being served.
  let paidSettled = false;
  const paidPromise = paidAsk(base, "33").then((res) => {
    paidSettled = true;
    return res;
  });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(paidSettled, false, "paid request must wait for boot settle");

  chain.releaseRedeem();
  const boot = await pay.bootSettled;
  assert.equal(boot.restored, 2);
  assert.equal(boot.settled, 2);
  assert.equal(boot.waiting, 0);
  assert.equal(boot.error, undefined);
  assert.deepEqual(chain.batches, [["11".repeat(32), "22".repeat(32)]]);
  assert.ok(logs.some((l) => l.includes("boot: 2 restored proof(s)")));
  assert.ok(logs.some((l) => l.includes("boot settle done: settled 2")));

  // The waiting paid request now proceeds (dummy proof -> invalid_proof).
  const paid = await paidPromise;
  assert.equal(paid.status, 402);
  assert.equal(
    base64DecodeJson<PaymentRequired>(paid.headers.get("payment-required")!).error,
    "invalid_proof",
  );

  // Replaying a restored ticket is blocked: settled in the queue (and
  // spent on-chain in reality), never served a second time.
  const replay = await paidAsk(base, "11");
  assert.equal(replay.status, 402);
  assert.equal(
    base64DecodeJson<PaymentRequired>(replay.headers.get("payment-required")!).error,
    "nullifier_reused",
  );
  assert.equal(pay.stats().waiting, 0);
  assert.equal(pay.stats().bootSettling, false);
});

test("boot settle failure: reason logged, proofs stay queued for the sweep, paid requests served again", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();
  const queueFile = seedQueueFile(payTo, ["44"]);
  const chain = fakeChain({ redeemError: "rpc unavailable (simulated)" });
  const logs: string[] = [];
  const pay = makeHandler(payTo, merchant, queueFile, chain, logs);
  const base = await serve(t, pay);

  const boot = await pay.bootSettled;
  assert.equal(boot.restored, 1);
  assert.equal(boot.settled, 0);
  assert.equal(boot.waiting, 1);
  assert.match(boot.error ?? "", /rpc unavailable/);
  assert.ok(
    logs.some((l) => l.includes("boot settle FAILED") && l.includes("remain queued")),
    `failure must be logged with reason, got: ${logs.join(" | ")}`,
  );
  // Still pending in the persisted queue — not silently dropped.
  const reloaded = new ProofQueue(new FileProofQueueStore(queueFile));
  assert.equal(reloaded.pending().length, 1);
  assert.equal(reloaded.hasNullifier("44".repeat(32)), true);

  // Gate lifts after the failed attempt: a new paid request is processed
  // (dummy proof -> invalid_proof) rather than blocked forever.
  const paid = await paidAsk(base, "55");
  assert.equal(paid.status, 402);
  assert.equal(
    base64DecodeJson<PaymentRequired>(paid.headers.get("payment-required")!).error,
    "invalid_proof",
  );
});

test("paid request during a hung boot settle gets a bounded 503 with retry hint, ticket not consumed", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();
  const queueFile = seedQueueFile(payTo, ["66"]);
  const chain = fakeChain({ holdRedeem: true });
  const logs: string[] = [];
  const pay = makeHandler(payTo, merchant, queueFile, chain, logs, { bootSettleTimeoutMs: 50 });
  const base = await serve(t, pay);

  const res = await paidAsk(base, "77");
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "5");
  const body = (await res.json()) as { error: string; retryAfterSeconds: number };
  assert.equal(body.error, "settling_restored_proofs");
  assert.equal(body.retryAfterSeconds, 5);
  // The 503 did not reserve/consume the new ticket.
  assert.equal(pay.stats().reusedBlocked, 0);

  chain.releaseRedeem();
  const boot = await pay.bootSettled;
  assert.equal(boot.settled, 1);
  // Same proof can be retried after the hint (dummy proof -> invalid_proof,
  // crucially not nullifier_reused).
  const retry = await paidAsk(base, "77");
  assert.equal(retry.status, 402);
  assert.equal(
    base64DecodeJson<PaymentRequired>(retry.headers.get("payment-required")!).error,
    "invalid_proof",
  );
});

test("empty queue at boot: no settlement attempted, nothing gated", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();
  const queueFile = seedQueueFile(payTo, []);
  const chain = fakeChain();
  const logs: string[] = [];
  const pay = makeHandler(payTo, merchant, queueFile, chain, logs);
  const base = await serve(t, pay);

  const boot = await pay.bootSettled;
  assert.deepEqual(boot, { restored: 0, settled: 0, dropped: [], waiting: 0 });
  assert.deepEqual(chain.batches, []);
  assert.equal(pay.stats().bootSettling, false);
  const unpaid = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: "hi" }),
  });
  assert.equal(unpaid.status, 402);
});
