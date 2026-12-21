import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MemoryTicketStore,
  MerkleTree,
  ShadowPassClient,
  TreeSyncError,
  be32,
  commitmentOf,
  initPoseidon,
  mergeLeaves,
  parseLeafSnapshot,
  snapshotUrlLoader,
  type LeafSnapshot,
  type Prover,
} from "../src/index.js";

const POOL = "CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME";
const leaf = (n: number) => be32(commitmentOf(BigInt(1000 + n), BigInt(2000 + n)));
const rootOf = (leaves: string[]) =>
  new MerkleTree(20, leaves.map((h) => BigInt("0x" + h)))
    .root()
    .toString(16)
    .padStart(64, "0");

const stubProver: Prover = {
  async prove() {
    throw new Error("not used in snapshot tests");
  },
};

/**
 * Client with the pool RPC surface stubbed (stats/health/events/root reads),
 * so syncTree's snapshot logic is tested without a live pool. The live
 * aged-out-window flow is scenario #51 in scripts/test-50.mjs.
 */
async function makeClient(opts: {
  snapshot?: LeafSnapshot | null;
  snapshotError?: Error;
  eventLeaves: Map<number, string>;
  nextLeafIndex: number;
  latestRoot: string;
  knownRoots?: Set<string>;
  eventFloorLedger?: number;
  oldestLedger?: number;
  latestLedger?: number;
  onFetchStart?: (startLedger: number) => void;
}) {
  await initPoseidon();
  const client = new ShadowPassClient({
    poolId: POOL,
    store: new MemoryTicketStore(POOL),
    prover: stubProver,
    snapshotLoader: async () => {
      if (opts.snapshotError) throw opts.snapshotError;
      return opts.snapshot ?? null;
    },
    ...(opts.eventFloorLedger !== undefined
      ? { eventFloorLedger: opts.eventFloorLedger }
      : {}),
  });
  const pool = client.pool as unknown as Record<string, unknown>;
  pool.stats = async () => ({
    nextLeafIndex: opts.nextLeafIndex,
    totalDeposits: opts.nextLeafIndex,
    totalRedeemed: 0,
    latestRoot: opts.latestRoot,
  });
  pool.health = async () => ({
    latestLedger: opts.latestLedger ?? 1_000_000,
    oldestLedger: opts.oldestLedger ?? 900_000,
    retention: 120_960,
  });
  pool.fetchDepositLeaves = async (o: { startLedger?: number }) => {
    opts.onFetchStart?.(o.startLedger ?? -1);
    return {
      leaves: opts.eventLeaves,
      latestLedger: opts.latestLedger ?? 1_000_000,
      oldestLedger: opts.oldestLedger ?? 900_000,
    };
  };
  pool.isKnownRoot = async (root: string) => opts.knownRoots?.has(root) ?? false;
  await client.init();
  return client;
}

const snapshotOf = (leaves: string[], ledger = 950_000): LeafSnapshot => ({
  poolId: POOL,
  generatedAt: "2026-12-17T00:00:00.000Z",
  ledger,
  leafCount: leaves.length,
  leaves,
});

test("parseLeafSnapshot validates shape, pool and leafCount", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1)];
  const ok = parseLeafSnapshot(snapshotOf(leaves), POOL);
  assert.equal(ok.leafCount, 2);
  assert.throws(
    () => parseLeafSnapshot({ ...snapshotOf(leaves), poolId: "COTHER" }, POOL),
    TreeSyncError,
  );
  assert.throws(
    () => parseLeafSnapshot({ ...snapshotOf(leaves), leafCount: 3 }, POOL),
    /leafCount/,
  );
  assert.throws(
    () => parseLeafSnapshot(snapshotOf(["zz".repeat(32)]), POOL),
    /not 64-char hex/,
  );
  assert.throws(() => parseLeafSnapshot(null, POOL), TreeSyncError);
});

test("mergeLeaves merges by index, tolerates overlap, rejects gap/conflict", async () => {
  await initPoseidon();
  const [a, b, c] = [leaf(0), leaf(1), leaf(2)];
  assert.deepEqual(mergeLeaves([a, b], new Map([[1, b], [2, c]])), [a, b, c]);
  assert.deepEqual(mergeLeaves([], new Map([[0, a]])), [a]);
  assert.throws(() => mergeLeaves([a], new Map([[2, c]])), /missing deposit leaf indices 1/);
  assert.throws(() => mergeLeaves([a, b], new Map([[1, c]])), /leaf 1 conflict/);
});

test("snapshotUrlLoader: 404 -> null, other failures throw", async () => {
  await initPoseidon();
  const leaves = [leaf(0)];
  const notFound = snapshotUrlLoader("/leaves/x.json", POOL, (async () =>
    new Response("nope", { status: 404 })) as typeof fetch);
  assert.equal(await notFound(), null);
  const ok = snapshotUrlLoader("/leaves/x.json", POOL, (async () =>
    Response.json(snapshotOf(leaves))) as typeof fetch);
  assert.equal((await ok())?.leafCount, 1);
  const boom = snapshotUrlLoader("/leaves/x.json", POOL, (async () =>
    new Response("err", { status: 500 })) as typeof fetch);
  await assert.rejects(boom(), TreeSyncError);
});

test("syncTree: snapshot + newer events only (aged-out window simulated)", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1), leaf(2), leaf(3)];
  let fetchStart = -1;
  const client = await makeClient({
    snapshot: snapshotOf(leaves.slice(0, 3), 950_000),
    // Events before the snapshot ledger have "aged out": the floor forces
    // the fetch to start at the snapshot ledger, so leaves 0..2 can only
    // come from the snapshot.
    eventFloorLedger: 950_000,
    eventLeaves: new Map([[3, leaves[3]!]]),
    nextLeafIndex: 4,
    latestRoot: rootOf(leaves),
    onFetchStart: (s) => (fetchStart = s),
  });
  const tree = await client.syncTree();
  assert.equal(fetchStart, 950_000);
  assert.equal(tree.root().toString(16).padStart(64, "0"), rootOf(leaves));
});

test("syncTree: snapshot root mismatch is refused", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1)];
  const client = await makeClient({
    snapshot: snapshotOf([leaf(9), leaf(8)]), // corrupt snapshot
    eventLeaves: new Map(),
    nextLeafIndex: 2,
    latestRoot: rootOf(leaves),
  });
  await assert.rejects(client.syncTree(), /does not match contract latest_root/);
});

test("syncTree: no snapshot (404) falls back to event-only sync", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1)];
  const client = await makeClient({
    snapshot: null,
    eventLeaves: new Map([
      [0, leaves[0]!],
      [1, leaves[1]!],
    ]),
    nextLeafIndex: 2,
    latestRoot: rootOf(leaves),
  });
  const tree = await client.syncTree();
  assert.equal(tree.size, 2);
});

test("syncTree: snapshot load failure + incomplete events fails loudly", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1), leaf(2)];
  const client = await makeClient({
    snapshotError: new TreeSyncError("leaf snapshot fetch failed: HTTP 500"),
    eventLeaves: new Map([[2, leaves[2]!]]), // early leaves aged out
    nextLeafIndex: 3,
    latestRoot: rootOf(leaves),
  });
  await assert.rejects(
    client.syncTree(),
    /missing deposit leaf indices 0, 1.*snapshot load failed/s,
  );
});

test("syncTree: stale snapshot with an aged-out gap fails, naming the gap", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1), leaf(2), leaf(3)];
  const client = await makeClient({
    snapshot: snapshotOf(leaves.slice(0, 2), 800_000), // covers 0..1 only
    oldestLedger: 900_000, // leaf 2's event already aged out
    eventLeaves: new Map([[3, leaves[3]!]]),
    nextLeafIndex: 4,
    latestRoot: rootOf(leaves),
  });
  await assert.rejects(client.syncTree(), /missing deposit leaf indices 2/);
});

test("syncTree: corrupt snapshot falls back to event-only sync (#19)", async () => {
  await initPoseidon();
  const leaves = [leaf(0), leaf(1), leaf(2)];
  const corrupt = [...leaves];
  corrupt[1] = leaf(99); // one flipped leaf
  const client = await makeClient({
    snapshot: snapshotOf(corrupt),
    eventLeaves: new Map(leaves.map((l, i) => [i, l])),
    nextLeafIndex: 3,
    latestRoot: rootOf(leaves),
  });
  const tree = await client.syncTree();
  assert.equal(tree.root().toString(16).padStart(64, "0"), rootOf(leaves));
});
