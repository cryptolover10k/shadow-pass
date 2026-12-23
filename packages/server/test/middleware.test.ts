/**
 * Integration: Express + shadowPass middleware + a real Groth16 proof
 * (fixture ticket in a local tree), with chain access faked at the
 * PoolChain seam. The same flow against the live testnet pool is covered
 * by the SDK E2E (docs/sdk-report.md).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import {
  MerkleTree,
  SnarkjsProver,
  base64DecodeJson,
  base64EncodeJson,
  initPoseidon,
  parsePaymentRequired,
  parsePaymentResponse,
  ticketFromSecrets,
  type PaymentRequired,
} from "@shadowpass/client";
import { KeypairSigner } from "@shadowpass/client/node";
import { shadowPass, type PoolChain } from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const POOL = "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";
const ASSET = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

test("402 challenge, paid request with real proof, replay blocked, settle", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();

  // Local tree with 8 fixture leaves; ticket 0 is ours.
  const tickets = Array.from({ length: 8 }, (_, i) =>
    ticketFromSecrets(BigInt(1000 + i), BigInt(2000 + i), i),
  );
  const tree = new MerkleTree(20, tickets.map((x) => BigInt("0x" + x.commitment)));
  const knownRoot = tree.root().toString(16).padStart(64, "0");
  const spentOnChain = new Set<string>();
  const settledBatches: number[] = [];
  const chain: PoolChain = {
    isKnownRoot: async (r) => r === knownRoot,
    isSpent: async (n) => spentOnChain.has(n),
    redeemBatch: async (items) => {
      settledBatches.push(items.length);
      for (const i of items) spentOnChain.add(i.nullifierHash);
      return { hash: "ee".repeat(32), feeStroops: "87179" };
    },
    simulateRedeem: async () => null,
  };

  const pay = shadowPass({
    price: "0.01",
    payTo,
    pool: POOL,
    asset: ASSET,
    network: "stellar:testnet",
    vk: join(root, "circuits/artifacts/verification_key.json"),
    settler: new KeypairSigner(merchant),
    chain,
  });
  const app = express();
  app.use(pay.router);
  app.post("/ask", pay, (req, res) => res.json({ answer: "ok", q: req.body?.q }));
  const server = app.listen(0);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  // Unpaid -> x402 v2 challenge in header + body.
  const unpaid = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: "hi" }),
  });
  assert.equal(unpaid.status, 402);
  const challenge = parsePaymentRequired(unpaid.headers, await unpaid.text());
  assert.ok(challenge);
  assert.equal(challenge.x402Version, 2);
  assert.equal(challenge.accepts[0]!.scheme, "shadow-pass");
  assert.equal(challenge.accepts[0]!.amount, "100000");
  assert.equal(challenge.accepts[0]!.extra?.pool, POOL);
  assert.equal(challenge.accepts[0]!.payTo, payTo);

  // Prove for the exact request and pay.
  const body = JSON.stringify({ q: "What helps with anxiety at night?" });
  const prover = new SnarkjsProver({
    wasm: join(root, "circuits/artifacts/ticket_spend.wasm"),
    zkey: join(root, "circuits/artifacts/ticket_spend.zkey"),
  });
  const proved = await prover.prove(tickets[0]!, payTo, { method: "POST", path: "/ask", body }, tree);
  assert.ok(proved.proveMs > 0);
  const paymentHeader = base64EncodeJson({
    x402Version: 2,
    resource: challenge.resource,
    accepted: challenge.accepts[0],
    payload: proved.payload,
  });
  const paid = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": paymentHeader },
    body,
  });
  assert.equal(paid.status, 200);
  assert.deepEqual(await paid.json(), { answer: "ok", q: "What helps with anxiety at night?" });
  const paymentResponse = parsePaymentResponse(paid.headers);
  assert.equal(paymentResponse?.ticketAccepted, true);
  assert.equal(paymentResponse?.settlement, "pending");
  assert.equal(paymentResponse?.proofHash, proved.proofHash);

  let stats = (await (await fetch(`${base}/__shadowpass/stats`)).json()) as Record<string, unknown>;
  assert.equal(stats.waiting, 1);
  assert.equal(stats.validProofs, 1);
  assert.equal(stats.payer, "unknown");
  assert.equal(typeof stats.lastVerifyMs, "number");

  // Replay the exact same payment header -> nullifier check blocks it.
  const replay = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": paymentHeader },
    body,
  });
  assert.equal(replay.status, 402);
  const replayBody = base64DecodeJson<PaymentRequired>(replay.headers.get("payment-required")!);
  assert.equal(replayBody.error, "nullifier_reused");

  // Same proof, different body -> request binding rejects it.
  const tampered = await fetch(`${base}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": paymentHeader },
    body: JSON.stringify({ q: "a different question" }),
  });
  assert.equal(tampered.status, 402);
  assert.equal(
    base64DecodeJson<PaymentRequired>(tampered.headers.get("payment-required")!).error,
    "request_hash_mismatch",
  );

  // Settle: batch recorded, stats reflect it, nullifier now spent on-chain.
  const settle = (await (await fetch(`${base}/__shadowpass/settle`, { method: "POST" })).json()) as {
    settled: number;
    batches: { txHash: string; count: number }[];
  };
  assert.equal(settle.settled, 1);
  assert.equal(settle.batches[0]!.count, 1);
  assert.deepEqual(settledBatches, [1]);
  stats = (await (await fetch(`${base}/__shadowpass/stats`)).json()) as Record<string, unknown>;
  assert.equal(stats.waiting, 0);
  assert.equal(stats.earnedSettledStroops, "100000");
  assert.equal(stats.earnedSettled, "0.01");
  assert.equal(stats.reusedBlocked, 1);
  const batches = (await (await fetch(`${base}/__shadowpass/batches`)).json()) as {
    batches: unknown[];
  };
  assert.equal(batches.batches.length, 1);
  // Sanity: VK file really is the ticket_spend VK (4 public inputs).
  const vk = JSON.parse(readFileSync(join(root, "circuits/artifacts/verification_key.json"), "utf8"));
  assert.equal(vk.nPublic, 4);
});

test("validateRequest rejects before payment; oversized body is 413 JSON (#47/#48)", async (t) => {
  await initPoseidon();
  const merchant = Keypair.random();
  const chain: PoolChain = {
    isKnownRoot: async () => false,
    isSpent: async () => false,
    redeemBatch: async () => ({ hash: "ee".repeat(32) }),
    simulateRedeem: async () => null,
  };
  const pay = shadowPass({
    price: "0.1",
    payTo: merchant.publicKey(),
    pool: POOL,
    asset: ASSET,
    vk: join(root, "circuits/artifacts/verification_key.json"),
    settler: new KeypairSigner(merchant),
    chain,
    validateRequest: (req) => {
      const q = (req.body as { q?: unknown } | undefined)?.q;
      return typeof q === "string" && q.trim() !== ""
        ? null
        : { status: 400, error: "expected JSON body { q: string }" };
    },
  });
  const app = express();
  app.post("/ask", pay, (_req, res) => res.json({ answer: "ok" }));
  const server = app.listen(0);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (body: string) =>
    fetch(`${base}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });

  const empty = await post(JSON.stringify({ q: "   " }));
  assert.equal(empty.status, 400, "empty question rejected before 402/payment");
  assert.match(empty.headers.get("content-type") ?? "", /application\/json/);

  const valid = await post(JSON.stringify({ q: "hi" }));
  assert.equal(valid.status, 402, "valid unpaid request still gets the challenge");

  const big = await post(JSON.stringify({ q: "x".repeat(1_100_000) }));
  assert.equal(big.status, 413);
  assert.match(big.headers.get("content-type") ?? "", /application\/json/);
  assert.equal((await big.json()).error, "request_body_too_large");

  const afterBig = await post(JSON.stringify({ q: "hi again" }));
  assert.equal(afterBig.status, 402, "keep-alive socket survives a 413 (#49)");

  const s = pay.stats();
  assert.equal(s.validProofs, 0, "nothing queued");
  assert.equal(s.waiting, 0);
});

test("dead RPC -> 503 rpc_unavailable + Retry-After, ticket not burned (#32)", async (t) => {
  await initPoseidon();
  const { RpcUnavailableError } = await import("@shadowpass/client");
  const merchant = Keypair.random();
  const payTo = merchant.publicKey();
  const tickets = Array.from({ length: 8 }, (_, i) =>
    ticketFromSecrets(BigInt(3000 + i), BigInt(4000 + i), i),
  );
  const tree = new MerkleTree(20, tickets.map((x) => BigInt("0x" + x.commitment)));
  const knownRoot = tree.root().toString(16).padStart(64, "0");
  let rpcDown = true;
  const chain: PoolChain = {
    isKnownRoot: async (r) => {
      if (rpcDown) throw new RpcUnavailableError("https://127.0.0.1:9", "isKnownRoot failed");
      return r === knownRoot;
    },
    isSpent: async () => {
      if (rpcDown) throw new RpcUnavailableError("https://127.0.0.1:9", "isSpent failed");
      return false;
    },
    redeemBatch: async () => ({ hash: "ee".repeat(32) }),
    simulateRedeem: async () => null,
  };
  const pay = shadowPass({
    price: "0.1",
    payTo,
    pool: POOL,
    asset: ASSET,
    vk: join(root, "circuits/artifacts/verification_key.json"),
    settler: new KeypairSigner(merchant),
    chain,
  });
  const app = express();
  app.use(pay.router);
  app.post("/ask", pay, (_req, res) => res.json({ answer: "ok" }));
  const server = app.listen(0);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const body = JSON.stringify({ q: "dead rpc question?" });
  const prover = new SnarkjsProver({
    wasm: join(root, "circuits/artifacts/ticket_spend.wasm"),
    zkey: join(root, "circuits/artifacts/ticket_spend.zkey"),
  });
  const proved = await prover.prove(tickets[0]!, payTo, { method: "POST", path: "/ask", body }, tree);
  const paymentHeader = base64EncodeJson({
    x402Version: 2,
    payload: proved.payload,
  });
  const post = () =>
    fetch(`${base}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": paymentHeader },
      body,
    });

  const down = await post();
  assert.equal(down.status, 503, "retryable 503, not 500");
  assert.equal(down.headers.get("retry-after"), "5");
  assert.match(down.headers.get("content-type") ?? "", /application\/json/);
  const downBody = (await down.json()) as { error: string; retryAfterSeconds: number };
  assert.equal(downBody.error, "rpc_unavailable");
  assert.equal(downBody.retryAfterSeconds, 5);
  assert.equal(pay.stats().waiting, 0, "nothing queued on RPC failure");
  assert.equal(pay.stats().validProofs, 0);

  // Same proof after RPC recovers: reservation was released, ticket intact.
  rpcDown = false;
  const retry = await post();
  assert.equal(retry.status, 200, "same proof accepted after RPC recovery");
  assert.equal(pay.stats().waiting, 1);
});
