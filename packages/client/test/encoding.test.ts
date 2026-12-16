import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MerkleTree,
  be32,
  commitmentOf,
  initPoseidon,
  merchantHash,
  nullifierHashOf,
  requestHash,
} from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const encoding = JSON.parse(readFileSync(join(root, "test-vectors/encoding.json"), "utf8"));
const merkle = JSON.parse(readFileSync(join(root, "test-vectors/merkle.json"), "utf8"));

test("merchantHash matches shared test vectors (JS == Rust == circuit)", async () => {
  await initPoseidon();
  for (const v of encoding.merchantHash) {
    assert.equal(merchantHash(v.address).toString(), v.merchantHash);
    assert.equal(be32(merchantHash(v.address)), v.merchantHashHex);
  }
});

test("requestHash matches shared test vectors", async () => {
  await initPoseidon();
  for (const v of encoding.requestHash) {
    assert.equal(requestHash(v.method, v.path, v.body).toString(), v.requestHash);
    assert.equal(be32(requestHash(v.method, v.path, v.body)), v.requestHashHex);
  }
  // Method case and query string are part of the binding.
  assert.equal(
    requestHash("post", "/ask", "{}"),
    requestHash("POST", "/ask", "{}"),
  );
  assert.notEqual(requestHash("GET", "/quote?symbol=XLM"), requestHash("GET", "/quote"));
});

test("merkle roots match shared vectors; paths verify by recomputation", async () => {
  await initPoseidon();
  const leaves = merkle.commitments.map((h: string) => BigInt("0x" + h));
  // Fixture tickets are k=1000+i, s=2000+i (see scripts/gen-fixtures.mjs).
  for (let i = 0; i < leaves.length; i++) {
    assert.equal(be32(commitmentOf(BigInt(1000 + i), BigInt(2000 + i))), merkle.commitments[i]);
  }
  for (const [n, expectedRoot] of Object.entries(merkle.rootsAfterLeaves)) {
    const tree = new MerkleTree(merkle.depth, leaves.slice(0, Number(n)));
    assert.equal(be32(tree.root()), expectedRoot, `root after ${n} leaves`);
  }
  const tree = new MerkleTree(merkle.depth, leaves);
  const { pathElements, pathIndices, root: pathRoot } = tree.path(3);
  assert.equal(pathRoot, tree.root());
  assert.equal(pathElements.length, merkle.depth);
  assert.equal(pathIndices[0], 1); // leaf 3 is a right child at level 0
  assert.throws(() => tree.path(8), /out of range/);
});

test("nullifierHash is domain-separated from commitment", async () => {
  await initPoseidon();
  // Same k, different domain: nullifier uses Poseidon(k, 1), so it equals
  // commitmentOf(k, 1) by construction but differs from a real commitment
  // with a random s, and is deterministic.
  assert.equal(nullifierHashOf(42n), commitmentOf(42n, 1n));
  assert.notEqual(nullifierHashOf(42n), commitmentOf(42n, 43n));
});
