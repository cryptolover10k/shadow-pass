/**
 * Publish a leaf snapshot for the current pool (FIX 0: RPC retention aging).
 *
 * Soroban RPC `getEvents` retains only ~120,960 ledgers (~7 days on
 * testnet). Once the pool's early deposits age out, a fresh browser wallet
 * can no longer rebuild the Merkle tree from events alone and cannot prove.
 * This script writes every deposit leaf (public Poseidon commitments, in
 * leaf order — no secrets) to `apps/web/public/leaves/<poolId>.json`:
 *
 *   { poolId, generatedAt, ledger, leafCount, leaves: [hex, ...] }
 *
 * `ledger` = covered up to that ledger (inclusive). The web client loads
 * the snapshot, fetches only newer deposit events, and verifies the rebuilt
 * root against the contract before trusting it (packages/client/src/
 * snapshot.ts + client.ts `syncTree`).
 *
 * Merge behaviour: if a snapshot already exists, its leaves are the base
 * and only events from max(snapshot.ledger, RPC oldestLedger) are fetched,
 * so daily runs keep working after early events age out. If there is a gap
 * (deposits neither in the old snapshot nor in the retention window — i.e.
 * the daily run was skipped for too long) or the rebuilt root does not
 * match the contract, this fails loudly and writes nothing.
 *
 * Run: npm run snapshot:leaves   (builds @shadowpass/client first)
 * Daily: .github/workflows/snapshot-leaves.yml (cron + manual dispatch).
 * No secrets needed: deposit events and pool stats are public reads; the
 * simulation source is the public production merchant address.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MerkleTree,
  PoolClient,
  initPoseidon,
  mergeLeaves,
  parseLeafSnapshot,
} from "../packages/client/dist/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const deployments = JSON.parse(
  readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"),
);
const POOL = process.env.POOL_CONTRACT_ID ?? deployments.pool.contractId;
const DEPTH = deployments.pool.depth ?? 20;
const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
// Public funded account used only as the simulation source for read-only
// pool calls (simulation spends nothing). No secret involved.
const SIM_SOURCE =
  deployments.production?.merchantAddress ?? deployments.pool.admin;
const OUT = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);

await initPoseidon();
const pool = new PoolClient({
  poolId: POOL,
  rpcUrl: RPC_URL,
  simulationSource: SIM_SOURCE,
});

let existing = null;
if (existsSync(OUT)) {
  existing = parseLeafSnapshot(JSON.parse(readFileSync(OUT, "utf8")), POOL);
  console.log(
    `existing snapshot: ${existing.leafCount} leaves to ledger ${existing.ledger} ` +
      `(generated ${existing.generatedAt})`,
  );
}

const health = await pool.health();
console.log(
  `rpc: latestLedger=${health.latestLedger} oldestLedger=${health.oldestLedger} ` +
    `retention=${health.retention}`,
);
if (existing && existing.ledger < health.oldestLedger)
  console.log(
    `note: snapshot ledger ${existing.ledger} is older than the RPC window ` +
      `(oldest ${health.oldestLedger}); merging by leaf index and gap-checking ` +
      `against contract stats`,
  );

// Fetch + verify, retrying while deposits land mid-run. `coveredToLedger`
// is captured before the final event fetch so the published ledger never
// claims coverage past what was actually fetched (client overlap-merges
// events from that ledger onward, so a conservative value is safe).
let leaves = null;
let stats = null;
let coveredToLedger = null;
for (let attempt = 0; attempt < 5; attempt++) {
  const before = await pool.health();
  stats = await pool.stats();
  const startLedger = Math.min(
    Math.max(existing?.ledger ?? before.oldestLedger, before.oldestLedger),
    before.latestLedger,
  );
  const found = await pool.fetchDepositLeaves({ startLedger });
  // Throws TreeSyncError on a gap/conflict: fail loudly, write nothing.
  leaves = mergeLeaves(existing?.leaves ?? [], found.leaves, "leaf snapshot");
  coveredToLedger = before.latestLedger;
  stats = await pool.stats();
  if (leaves.length === stats.nextLeafIndex) break;
  if (leaves.length > stats.nextLeafIndex)
    throw new Error(
      `snapshot merge found ${leaves.length} leaves but pool reports ` +
        `${stats.nextLeafIndex} deposits; refusing to write`,
    );
  console.log(
    `deposits landed mid-run (${leaves.length}/${stats.nextLeafIndex} leaves), retrying…`,
  );
  leaves = null;
}
if (!leaves)
  throw new Error("snapshot did not converge after 5 attempts; nothing written");
if (leaves.length !== stats.nextLeafIndex)
  throw new Error(
    `snapshot incomplete: ${leaves.length} leaves vs ${stats.nextLeafIndex} ` +
      `pool deposits (totalDeposits=${stats.totalDeposits}); nothing written. ` +
      `Deposits between the old snapshot and the RPC window may have aged out.`,
  );

const tree = new MerkleTree(DEPTH, leaves.map((h) => BigInt("0x" + h)));
const root = tree.root().toString(16).padStart(64, "0");
if (root !== stats.latestRoot && !(await pool.isKnownRoot(root)))
  throw new Error(
    `rebuilt root ${root} does not match contract latest_root ` +
      `${stats.latestRoot} and is not a known root; refusing to write snapshot`,
  );
console.log(
  `verified: ${leaves.length} leaves, root ${root} ` +
    (root === stats.latestRoot ? "== latest_root" : "is a known root"),
);

// Always rewrite, even when the leaf list is unchanged: generatedAt and
// the covered ledger must advance daily so (a) freshness checks
// (verify:evidence, scenario #88) measure the Action's liveness, not the
// last deposit, and (b) the covered ledger never drifts toward the RPC
// retention edge during quiet periods. Found 2026-12-21: the Action ran
// green daily Dec 19-21 but committed nothing because no deposits had
// landed, leaving generatedAt frozen at Dec 18 and verify:evidence red.
if (
  existing &&
  existing.leafCount === leaves.length &&
  existing.leaves.every((h, i) => h === leaves[i])
)
  console.log(
    `leaves unchanged (${leaves.length}); refreshing generatedAt/ledger anyway`,
  );

const snapshot = {
  poolId: POOL,
  generatedAt: new Date().toISOString(),
  ledger: coveredToLedger,
  leafCount: leaves.length,
  leaves,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snapshot, null, 1) + "\n");
console.log(
  `wrote ${OUT}: leafCount=${snapshot.leafCount} ledger=${snapshot.ledger} ` +
    `generatedAt=${snapshot.generatedAt}`,
);
