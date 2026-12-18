/**
 * Re-check every headline ShadowPass claim against public sources.
 *
 * No keys, no secrets, nothing to install beyond the repo's own deps:
 * reads Soroban RPC (pool config/stats/root), Horizon (recorded
 * transactions), the published leaf snapshot, the live demo merchant
 * (/health, stats, unpaid 402 shape) and the live web app, and compares
 * them with deployments/testnet.json, docs/test-50-results.json and
 * README.md. Prints one PASS/FAIL line per check and exits nonzero if
 * any check fails.
 *
 * Run: npm run verify:evidence   (builds @shadowpass/client first)
 *
 * The demo merchant runs on Render's free tier and may be asleep; the
 * first /health ping can take ~30-60s while it wakes. That is reported,
 * not failed, as long as it wakes and answers correctly.
 */
import { readFileSync } from "node:fs";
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
const readme = readFileSync(join(ROOT, "README.md"), "utf8");
const testResults = JSON.parse(
  readFileSync(join(ROOT, "docs/test-50-results.json"), "utf8"),
);
const POOL = deployments.pool.contractId;
const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const MERCHANT = deployments.production.merchantApi;
const WEB = deployments.production.web;

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  return ok;
}

async function fetchJson(url, opts = {}, timeoutMs = 30_000) {
  const res = await fetch(url, {
    ...opts,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* body stays null; callers check status/text */
  }
  return { res, body, text };
}

console.log(
  `ShadowPass evidence check — ${new Date().toISOString()} (Stellar testnet, public reads only)\n`,
);

// --- Pool contract vs deployments record -----------------------------------
await initPoseidon();
const pool = new PoolClient({
  poolId: POOL,
  rpcUrl: RPC_URL,
  simulationSource: deployments.production.merchantAddress,
});

const config = await pool.config();
check(
  "pool denomination matches deployments",
  config.denomination === BigInt(deployments.pool.denomination),
  `${config.denomination} stroops (0.1 XLM/ticket)`,
);
check(
  "pool token is the native XLM SAC in deployments",
  config.token === deployments.pool.token,
  config.token,
);
check(
  "pool depth matches deployments",
  config.depth === deployments.pool.depth,
  `depth ${config.depth}`,
);

const stats = await pool.stats();
check(
  "pool stats are live and consistent",
  stats.nextLeafIndex === stats.totalDeposits &&
    stats.totalDeposits >= deployments.seed.tickets &&
    stats.totalRedeemed >= deployments.currentPoolEvidence.settlementCount,
  `${stats.totalDeposits} deposited, ${stats.totalRedeemed} redeemed, ` +
    `${stats.totalDeposits - stats.totalRedeemed} unspent tickets in the pool right now`,
);

// --- Leaf snapshot: the aged-out-RPC sync path ------------------------------
const snapshotPath = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);
const snapshot = parseLeafSnapshot(
  JSON.parse(readFileSync(snapshotPath, "utf8")),
  POOL,
);
check(
  "published leaf snapshot is well-formed for this pool",
  snapshot.leafCount === snapshot.leaves.length &&
    snapshot.leafCount <= stats.nextLeafIndex,
  `${snapshot.leafCount} leaves to ledger ${snapshot.ledger}, generated ${snapshot.generatedAt}`,
);
const snapshotAgeDays =
  (Date.now() - Date.parse(snapshot.generatedAt)) / 86_400_000;
check(
  "leaf snapshot is fresh (daily Action; RPC retains ~7 days of events)",
  snapshotAgeDays < 2,
  `${snapshotAgeDays.toFixed(2)} days old`,
);

// Rebuild exactly as a fresh wallet does: snapshot leaves + newer deposit
// events (clamped into the RPC retention window), then root-check.
const health = await pool.health();
const startLedger = Math.min(
  Math.max(snapshot.ledger, health.oldestLedger),
  health.latestLedger,
);
const found = await pool.fetchDepositLeaves({ startLedger });
const merged = mergeLeaves(snapshot.leaves, found.leaves, "verify");
const tree = new MerkleTree(
  deployments.pool.depth,
  merged.map((h) => BigInt("0x" + h)),
);
const rebuiltRoot = tree.root().toString(16).padStart(64, "0");
const liveStats = await pool.stats();
check(
  "fresh-wallet sync (snapshot + newer events) rebuilds the contract root",
  merged.length === liveStats.nextLeafIndex &&
    (rebuiltRoot === liveStats.latestRoot ||
      (await pool.isKnownRoot(rebuiltRoot))),
  `${merged.length} leaves, root ${rebuiltRoot.slice(0, 12)}… ` +
    (rebuiltRoot === liveStats.latestRoot
      ? "== latest_root"
      : "is a known root"),
);

// --- Recorded transactions exist and succeeded (Horizon) --------------------
const evidenceTxs = [
  ["pool deploy", deployments.pool.deployTx],
  ["first seed deposit (240-ticket seed)", deployments.seed.txHashes[0]],
  ["current-pool evidence deposit (10 tickets)", deployments.currentPoolEvidence.depositTx],
  ["current-pool settlement batch of 3", deployments.currentPoolEvidence.settlementTx],
  ...deployments.normalTrail.txs.map((t, i) => [
    `normal-trail direct payment ${i + 1}/3 (labelled, not facilitator)`,
    t.hash,
  ]),
  ["screenshot-session deposit", "80e73203ddc511fe0a2558e48d093e3b8f72c5b6057690461fb0a582ddd6be94"],
  ["screenshot-session settlement batch", "560795105a50f70b65f1709384d3986a7acebbcc8bc036335ee1fa31cef96fa9"],
  ["spike Groth16 verify returning true", deployments.spikeVerify.verifyTx],
];
for (const [label, hash] of evidenceTxs) {
  const { res, body } = await fetchJson(`${HORIZON}/transactions/${hash}`);
  check(
    `tx on chain: ${label}`,
    res.ok && body?.successful === true && body?.hash === hash,
    `${hash.slice(0, 12)}… ledger ${body?.ledger ?? "?"}`,
  );
}

// --- Demo merchant: health, stats, unpaid 402 shape -------------------------
let merchantHealth = null;
let wakeMs = 0;
for (let attempt = 0; attempt < 6 && !merchantHealth; attempt++) {
  const t0 = Date.now();
  try {
    const { res, body } = await fetchJson(`${MERCHANT}/health`, {}, 75_000);
    wakeMs = Date.now() - t0;
    if (res.ok && body?.ok) merchantHealth = body;
  } catch {
    wakeMs = Date.now() - t0;
  }
  if (!merchantHealth) await new Promise((r) => setTimeout(r, 5_000));
}
check(
  "demo merchant /health answers (wake ping; free tier may cold-start)",
  merchantHealth !== null,
  merchantHealth
    ? `answered in ${(wakeMs / 1000).toFixed(1)}s`
    : "no answer after retries",
);
if (!merchantHealth) {
  check("merchant serves the current pool and recorded payTo", false, "merchant unreachable");
  check("merchant stats denomination matches the pool", false, "merchant unreachable");
  check("unpaid /ask returns the x402 v2 shadow-pass 402", false, "merchant unreachable");
} else {
  check(
    "merchant serves the current pool and recorded payTo",
    merchantHealth.pool === POOL &&
      merchantHealth.payTo === deployments.production.merchantAddress,
    `pool ${merchantHealth.pool?.slice(0, 8)}…, payTo ${merchantHealth.payTo?.slice(0, 8)}…`,
  );
  const { body: mStats } = await fetchJson(`${MERCHANT}/__shadowpass/stats`);
  check(
    "merchant stats denomination matches the pool",
    mStats?.denominationStroops === deployments.pool.denomination &&
      mStats?.payer === "unknown",
    `denominationStroops=${mStats?.denominationStroops}, payer=${mStats?.payer}`,
  );
  const { res, body } = await fetchJson(`${MERCHANT}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "evidence check — unpaid on purpose" }),
  });
  const accept = body?.accepts?.[0];
  check(
    "unpaid /ask returns the x402 v2 shadow-pass 402",
    res.status === 402 &&
      res.headers.has("payment-required") &&
      accept?.scheme === "shadow-pass" &&
      accept?.amount === deployments.pool.denomination &&
      accept?.extra?.pool === POOL &&
      accept?.network === "stellar:testnet" &&
      accept?.payTo === deployments.production.merchantAddress,
    `HTTP ${res.status}, scheme=${accept?.scheme}, amount=${accept?.amount}`,
  );
}

// --- Live web app ------------------------------------------------------------
const landing = await fetchJson(`${WEB}/`);
check(
  "live landing page serves the current pool and ticket price",
  landing.res.ok &&
    landing.text.includes("0.1 XLM") &&
    landing.text.includes(POOL.slice(0, 8)),
  `HTTP ${landing.res.status}`,
);
const liveSnapshot = await fetchJson(`${WEB}/leaves/${POOL}.json`);
check(
  "live site serves the leaf snapshot a fresh wallet syncs from",
  liveSnapshot.res.ok && liveSnapshot.body?.poolId === POOL,
  `${liveSnapshot.body?.leafCount ?? "?"} leaves, generated ${liveSnapshot.body?.generatedAt ?? "?"}`,
);

// --- Repo records agree with each other --------------------------------------
check(
  "51-scenario results file records a clean pass",
  testResults.total === 51 &&
    testResults.passed === 51 &&
    testResults.failed === 0,
  `${testResults.passed}/${testResults.total}, ran ${testResults.ranAt}`,
);
check(
  "README cites the current pool, evidence settlement and 51/51",
  readme.includes(POOL) &&
    readme.includes(deployments.currentPoolEvidence.settlementTx) &&
    readme.includes("51/51"),
  "pool id + settlement tx + scenario count present",
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
