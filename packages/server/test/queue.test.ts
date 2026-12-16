import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  FileProofQueueStore,
  MemoryProofQueueStore,
  ProofQueue,
  type QueuedProof,
} from "../src/index.js";

function item(nullifier: string): QueuedProof {
  return {
    id: `q_${nullifier}`,
    nullifierHash: nullifier.repeat(32),
    root: "aa".repeat(32),
    requestHash: "bb".repeat(32),
    proof: { a: "00".repeat(64), b: "00".repeat(128), c: "00".repeat(64) },
    proofHash: "cc".repeat(32),
    merchant: "GDWRTZPUOYQDVAFPN2UB4HAXFSKN6CIOF6GX4OBA2RG5JYE64CKXOW4O",
    amountStroops: "100000",
    receivedAt: new Date().toISOString(),
    status: "pending",
  };
}

test("pending nullifier reservation blocks concurrent reuse", () => {
  const queue = new ProofQueue(new MemoryProofQueueStore());
  const n = "11".repeat(32);
  assert.equal(queue.reserve(n), true);
  assert.equal(queue.reserve(n), false); // in-flight duplicate
  queue.release(n);
  assert.equal(queue.reserve(n), true);
  queue.enqueue(item("11"));
  assert.equal(queue.hasNullifier(n), true); // queued
  assert.equal(queue.reserve(n), false);
  assert.equal(queue.pending().length, 1);
});

test("queue persists counters, batches and earned total across restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "shadowpass-queue-"));
  const path = join(dir, "queue.json");
  const queue = new ProofQueue(new FileProofQueueStore(path));
  queue.countRequest();
  queue.countValidProof(12);
  queue.countReusedBlocked();
  const it = item("22");
  queue.enqueue(it);
  queue.markSettled([it], {
    txHash: "dd".repeat(32),
    count: 1,
    amountStroops: "100000",
    at: new Date().toISOString(),
    nullifierHashes: [it.nullifierHash],
  });
  const reloaded = new ProofQueue(new FileProofQueueStore(path));
  assert.equal(reloaded.state.counters.requests, 1);
  assert.equal(reloaded.state.counters.validProofs, 1);
  assert.equal(reloaded.state.counters.reusedBlocked, 1);
  assert.equal(reloaded.state.counters.lastVerifyMs, 12);
  assert.equal(reloaded.pending().length, 0);
  assert.equal(reloaded.earnedSettledStroops(), 100000n);
  assert.equal(reloaded.hasNullifier(it.nullifierHash), true); // settled still blocks reuse
});

test("dropped items no longer block the nullifier (bad proof can be retried)", () => {
  const queue = new ProofQueue(new MemoryProofQueueStore());
  const it = item("33");
  queue.enqueue(it);
  queue.markDropped(it, "UnknownRoot");
  assert.equal(queue.hasNullifier(it.nullifierHash), false);
  assert.equal(queue.pending().length, 0);
});
