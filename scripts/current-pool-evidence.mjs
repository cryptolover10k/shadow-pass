/**
 * Current-pool evidence flow (FIX 1, 2026-12-17): a fresh generated wallet
 * deposits tickets into the CURRENT pool, asks questions on the production
 * demo merchant, and settles one batch of 3 proofs — all real Stellar
 * testnet transactions. The deposit tx, settlement tx, merchant address and
 * dates are recorded in deployments/testnet.json as `currentPoolEvidence`
 * (the previous pool's SDK run is kept under `history.sdkE2e`), and the
 * chain/landing pages link those recorded transactions.
 *
 * Batch composition is recorded exactly: the merchant auto-settles at a
 * threshold of 3 queued proofs, so if a proof from an earlier flow is
 * already queued, the first batch can mix it in. This script keeps asking
 * (and settles via POST /__shadowpass/settle when needed) until a batch of
 * 3 proofs from THIS flow has settled, and records every batch it caused.
 *
 * Wallet/ticket secrets live only in gitignored .local/ (mode 600); the
 * recorded evidence contains public addresses and tx hashes only.
 * Testnet only, no real funds.
 *
 * Run: npm run evidence:current-pool   (builds the client first)
 * Env: MERCHANT_URL (default: deployments.production.merchantApi),
 *      EVIDENCE_TICKETS (default 10).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ShadowPassClient, initPoseidon } from "../packages/client/dist/index.js";
import { FileTicketStore, KeypairSigner, fileSnapshotLoader } from "../packages/client/dist/node.js";

const ROOT = process.cwd();
const deploymentsPath = join(ROOT, "deployments/testnet.json");
const deployments = JSON.parse(readFileSync(deploymentsPath, "utf8"));
const POOL = deployments.pool.contractId;
const MERCHANT_URL = (process.env.MERCHANT_URL ?? deployments.production.merchantApi).replace(/\/$/, "");
const TICKETS = Number(process.env.EVIDENCE_TICKETS ?? 10);
const QUESTIONS = [
  "Can I take ibuprofen with my blood pressure medication?",
  "What helps with anxiety at night?",
  "When should I see a doctor about chest pain?",
  "Is a home HIV test reliable?",
  "How often should I check my blood pressure?",
  "What are the signs of dehydration?",
  "Can I exercise with a cold?",
  "How much sleep do adults need?",
  "What helps with seasonal allergies?",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const explorerTx = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const normHash = (h) => String(h).replace(/^0x/, "").toLowerCase();

async function getJson(path) {
  const res = await fetch(`${MERCHANT_URL}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.json();
}
const merchantStats = () => getJson("/__shadowpass/stats");
const merchantBatches = async () => (await getJson("/__shadowpass/batches")).batches;

async function friendbot(address) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    if (res.ok || res.status === 400) return;
    await sleep(1500 * (i + 1));
  }
  throw new Error("friendbot failed");
}

// --- merchant must be the production one on the current pool ---
const health = await getJson("/health");
if (health.pool !== POOL) throw new Error(`merchant pool ${health.pool} != current pool ${POOL}`);
const merchantAddress = health.payTo;
const statsBefore = await merchantStats();
const batchesBefore = await merchantBatches();
console.log(
  `merchant ${MERCHANT_URL} payTo=${merchantAddress} pool=${POOL}\n` +
    `before: waiting=${statsBefore.waiting} batches=${statsBefore.batches} ` +
    `(a queued proof from an earlier flow would join the first auto-settled batch)`,
);

// --- fresh generated wallet (secret only in gitignored .local/, mode 600) ---
await initPoseidon();
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const local = join(ROOT, ".local/current-pool-evidence", stamp);
mkdirSync(local, { recursive: true });
const keypair = Keypair.random();
writeFileSync(join(local, "wallet-secret.json"), JSON.stringify({ secret: keypair.secret() }), {
  mode: 0o600,
});
chmodSync(join(local, "wallet-secret.json"), 0o600);
await friendbot(keypair.publicKey());
await sleep(400);
console.log(`fresh wallet ${keypair.publicKey()} (friendbot-funded, testnet)`);

const snapPath = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);
const client = new ShadowPassClient({
  poolId: POOL,
  store: new FileTicketStore(join(local, "tickets.json"), POOL),
  prover: {
    wasm: join(ROOT, "circuits/artifacts/ticket_spend.wasm"),
    zkey: join(ROOT, "circuits/artifacts/ticket_spend.zkey"),
  },
  signer: new KeypairSigner(keypair),
  ...(existsSync(snapPath) ? { snapshotLoader: fileSnapshotLoader(snapPath, POOL) } : {}),
});
await client.init();

// --- deposit ---
const depositAt = new Date().toISOString();
const buy = await client.buyTickets(TICKETS);
if (buy.depositTxs.length !== 1) throw new Error(`expected 1 deposit tx, got ${buy.depositTxs.length}`);
const depositTx = buy.depositTxs[0];
console.log(`deposit ${TICKETS} tickets tx ${depositTx}\n  ${explorerTx(depositTx)}`);

// --- ask questions until a clean batch of 3 from this flow settles ---
const receipts = [];
const causedBatches = [];
const seenBatchTxs = new Set(batchesBefore.map((b) => b.txHash));
let cleanBatch = null;

async function collectNewBatches() {
  for (const b of await merchantBatches()) {
    if (seenBatchTxs.has(b.txHash)) continue;
    seenBatchTxs.add(b.txHash);
    const mine = b.nullifierHashes.filter((h) =>
      receipts.some((r) => normHash(r.nullifierHash) === normHash(h)),
    ).length;
    const entry = { ...b, proofsFromThisFlow: mine };
    causedBatches.push(entry);
    console.log(
      `settled batch tx ${b.txHash} count=${b.count} amountStroops=${b.amountStroops} ` +
        `proofsFromThisFlow=${mine}/${b.count} at=${b.at}\n  ${explorerTx(b.txHash)}`,
    );
    if (b.count === 3 && mine === 3) cleanBatch = entry;
  }
}

for (let i = 0; i < QUESTIONS.length && !cleanBatch; i++) {
  const q = QUESTIONS[i];
  const { response, receipt } = await client.fetch(`${MERCHANT_URL}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status !== 200 || !receipt)
    throw new Error(`ask ${i + 1} failed: HTTP ${response.status} ${JSON.stringify(body)}`);
  receipts.push({
    question: q,
    at: new Date().toISOString(),
    proofHash: receipt.proofHash,
    nullifierHash: receipt.nullifierHash,
    proveMs: receipt.proveMs,
    settlement: receipt.settlement,
    answerPreview: String(body.answer ?? body.text ?? "").slice(0, 120),
  });
  console.log(
    `ask ${i + 1} "${q}" -> 200, proof ${receipt.proofHash.slice(0, 12)}…, ` +
      `prove ${receipt.proveMs}ms, settlement=${receipt.settlement}`,
  );
  // Give the auto-settle threshold (3 queued) a chance to fire, then settle
  // explicitly if our proofs are still queued and no clean batch yet. With
  // fewer than 3 proofs asked and some still queued, nothing can settle
  // yet (unless an earlier flow's queued proof completes a batch), so move
  // on to the next question quickly.
  for (let w = 0; w < 15 && !cleanBatch; w++) {
    await sleep(2000);
    await collectNewBatches();
    if (cleanBatch) break;
    const s = await merchantStats();
    if (s.waiting === 0) break;
    if (receipts.length < 3 && w >= 2) break;
    if (w === 14 && receipts.length >= 3) {
      console.log(`still waiting=${s.waiting}; POST /__shadowpass/settle`);
      const res = await fetch(`${MERCHANT_URL}/__shadowpass/settle`, { method: "POST" });
      if (!res.ok) throw new Error(`settle: HTTP ${res.status}`);
      await collectNewBatches();
    }
  }
}
if (!cleanBatch)
  throw new Error(
    `no clean batch of 3 from this flow after ${receipts.length} questions ` +
      `(batches caused: ${causedBatches.map((b) => b.txHash).join(", ") || "none"})`,
  );

const statsAfter = await merchantStats();
console.log(
  `after: waiting=${statsAfter.waiting} batches=${statsAfter.batches} ` +
    `earnedSettledStroops=${statsAfter.earnedSettledStroops}`,
);

// --- record evidence; previous pool's SDK run moves under history ---
if (deployments.sdkE2e) {
  deployments.history = { ...(deployments.history ?? {}), sdkE2e: deployments.sdkE2e };
  delete deployments.sdkE2e;
}
deployments.currentPoolEvidence = {
  pool: POOL,
  denominationStroops: deployments.pool.denomination,
  merchant: merchantAddress,
  merchantApi: MERCHANT_URL,
  wallet: keypair.publicKey(),
  note:
    "Real current-pool flow against the production demo merchant: a fresh generated " +
    "wallet deposited tickets, asked questions paid with ZK ticket proofs, and the " +
    "merchant settled a batch of 3 proofs from this flow to its own address. " +
    "Wallet/ticket secrets live only in gitignored .local/. Testnet only.",
  depositTickets: TICKETS,
  depositTx,
  depositAt,
  questions: receipts,
  settlementTx: cleanBatch.txHash,
  settlementAt: cleanBatch.at,
  settlementCount: cleanBatch.count,
  settlementAmountStroops: cleanBatch.amountStroops,
  ...(cleanBatch.feeStroops ? { settlementFeeStroops: cleanBatch.feeStroops } : {}),
  merchantWaitingBefore: statsBefore.waiting,
  batchesCaused: causedBatches.map((b) => ({
    txHash: b.txHash,
    count: b.count,
    amountStroops: b.amountStroops,
    at: b.at,
    proofsFromThisFlow: b.proofsFromThisFlow,
    nullifierHashes: b.nullifierHashes,
  })),
  ranAt: new Date().toISOString(),
};
writeFileSync(deploymentsPath, JSON.stringify(deployments, null, 1) + "\n");
console.log(
  `recorded currentPoolEvidence in deployments/testnet.json\n` +
    `deposit    ${explorerTx(depositTx)}\nsettlement ${explorerTx(cleanBatch.txHash)}`,
);
process.exit(0);
