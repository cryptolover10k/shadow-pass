/**
 * ShadowPass 100-scenario feedback run (Francis, 2026-12-21).
 *
 * Broader/deeper than scripts/test-50.mjs (51 scenarios, 2026-12-17):
 * chunk-boundary buys, backup tamper variants, pending/crash recovery,
 * corrupt-snapshot behaviour, concurrent buys, malformed-payment variants,
 * empty/oversized bodies, settlement isolation/boot/restart paths,
 * two-merchant race, per-public-input proof tampering, and production
 * checks (snapshot freshness, README numbers vs live, verify:evidence).
 *
 * Payments/settlement run against LOCAL merchants with generated keys so
 * production stats are only touched by the labelled production scenarios
 * (#86-#100, of which only #100 pays). Secrets live only in gitignored
 * .local/scenarios100/ (mode 600). The feedback doc contains public
 * addresses and tx hashes only. Testnet only, no real funds.
 *
 * A scenario FAIL is a finding, not a harness bug to hide: expectations
 * encode the behaviour a user/judge should see, and failures are reported
 * with evidence in docs/FEEDBACK-100-SCENARIOS.md. This script exits 1 if
 * any scenario fails, after writing both output files.
 *
 * Run: npm run scenarios:100   (builds first)
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import * as snarkjs from "snarkjs";
import {
  MemoryTicketStore,
  MerkleTree,
  PoolClient,
  ShadowPassClient,
  base64DecodeJson,
  base64EncodeJson,
  be32,
  commitmentOf,
  encodeProof,
  fromBe32,
  generateTicket,
  initPoseidon,
  merchantHash,
  nullifierHashOf,
  parseLeafSnapshot,
  parsePaymentRequired,
  parsePaymentResponse,
  poseidon2,
  proofHashOf,
  requestHash,
  ticketFromSecrets,
} from "../packages/client/dist/index.js";
import { FileTicketStore, KeypairSigner, fileSnapshotLoader } from "../packages/client/dist/node.js";
import { StellarPoolChain, shadowPass } from "../packages/server/dist/index.js";
import { createMerchantApp } from "../apps/merchant-demo/dist/app.js";

const ROOT = process.cwd();
const DEPLOYMENTS = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"));
const POOL = DEPLOYMENTS.pool.contractId;
const DENOMINATION = BigInt(DEPLOYMENTS.pool.denomination);
const ASSET = DEPLOYMENTS.pool.token;
const PROD_WEB = "https://shadowpass.govmind.xyz";
const PROD_MERCHANT = "https://shadowpass-merchant.onrender.com";
const PROD_PAYTO = DEPLOYMENTS.production.merchantAddress;
const WASM = join(ROOT, "circuits/artifacts/ticket_spend.wasm");
const ZKEY = join(ROOT, "circuits/artifacts/ticket_spend.zkey");
const VK_PATH = join(ROOT, "circuits/artifacts/verification_key.json");
const SNAP_PATH = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);
const LOCAL = join(ROOT, ".local/scenarios100", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(LOCAL, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const explorer = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const results = [];
const proveMs = [];
const verifyMs = [];
const settleFees = []; // {count, feeStroops}
const walletsGenerated = [];
const secretBook = {};
const runStarted = Date.now();

async function scenario(n, category, name, expected, fn) {
  const t0 = Date.now();
  try {
    const out = (await fn()) ?? {};
    results.push({
      n, category, name, expected,
      actual: out.actual ?? "as expected",
      pass: true, durationMs: Date.now() - t0,
      txs: out.txs ?? [], wallets: out.wallets ?? [],
    });
    console.log(`#${n} PASS ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({
      n, category, name, expected,
      actual: `FAILED: ${err instanceof Error ? err.message : String(err)}`,
      pass: false, durationMs: Date.now() - t0, txs: [], wallets: [],
    });
    console.log(`#${n} FAIL ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

async function friendbot(address) {
  for (let i = 0; i < 6; i++) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    if (res.ok || res.status === 400) return;
    await sleep(1500 * (i + 1));
  }
  throw new Error(`friendbot failed for ${short(address)}`);
}

async function makeWallet(label, { fund = true, clientOpts = {}, store } = {}) {
  const keypair = Keypair.random();
  secretBook[label] = keypair.secret();
  walletsGenerated.push({ label, address: keypair.publicKey() });
  if (fund) {
    await friendbot(keypair.publicKey());
    await sleep(300);
  }
  const signer = new KeypairSigner(keypair);
  const client = new ShadowPassClient({
    poolId: POOL,
    store: store ?? new FileTicketStore(join(LOCAL, `${label}-tickets.json`), POOL),
    prover: { wasm: WASM, zkey: ZKEY },
    signer,
    ...clientOpts,
  });
  await client.init();
  return { label, keypair, signer, client, address: keypair.publicKey() };
}

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function startMerchant(label, { settleThreshold = 0, settleIntervalMs = 0, keypair, queueFile } = {}) {
  const kp = keypair ?? Keypair.random();
  if (!keypair) {
    secretBook[label] = kp.secret();
    walletsGenerated.push({ label, address: kp.publicKey() });
    await friendbot(kp.publicKey());
    await sleep(300);
  }
  const qf = queueFile ?? join(LOCAL, `${label}-queue.json`);
  const { app, pay } = createMerchantApp({
    merchantKeypair: kp,
    poolId: POOL,
    asset: ASSET,
    vkPath: VK_PATH,
    queueFile: qf,
    settleThreshold,
    settleIntervalMs,
    webOrigin: PROD_WEB,
  });
  const warmMs = await pay.warmUp();
  const { server, url } = await listen(app);
  return { label, keypair: kp, pay, server, url, payTo: kp.publicKey(), warmMs, queueFile: qf };
}

/** Direct @shadowpass/server mount (options createMerchantApp doesn't expose). */
async function startDirectMerchant(label, { keypair, queueFile, bootSettle, settleEndpoint } = {}) {
  const kp = keypair;
  const qf = queueFile ?? join(LOCAL, `${label}-queue.json`);
  const pay = shadowPass({
    price: "0.1",
    payTo: kp.publicKey(),
    pool: POOL,
    asset: ASSET,
    network: "stellar:testnet",
    vk: VK_PATH,
    settler: new KeypairSigner(kp),
    queueFile: qf,
    corsOrigin: PROD_WEB,
    ...(bootSettle !== undefined ? { bootSettle } : {}),
    ...(settleEndpoint !== undefined ? { settleEndpoint } : {}),
    logger: (m) => console.log(`[${label}] ${m}`),
  });
  await pay.warmUp();
  const app = express();
  app.use(pay.router);
  app.post("/ask", pay, (req, res) => {
    const q = req.body?.q;
    if (typeof q !== "string" || q.trim() === "")
      return res.status(400).json({ error: "expected JSON body { q: string }" });
    res.json({ answer: "direct-merchant answer", disclaimer: "canned demo answer, not medical advice" });
  });
  const { server, url } = await listen(app);
  return { label, keypair: kp, pay, server, url, payTo: kp.publicKey(), queueFile: qf };
}

const merchants = [];
async function merchant(...args) {
  const m = await startMerchant(...args);
  merchants.push(m);
  return m;
}
function stopMerchant(m) {
  try { m.pay.close(); } catch { /* already closed */ }
  try { m.server.close(); } catch { /* already closed */ }
}

async function ask(wallet, merchantUrl, q, opts) {
  const { response, receipt } = await wallet.client.fetch(`${merchantUrl}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q }),
  }, opts);
  const body = await response.json().catch(() => ({}));
  if (receipt) proveMs.push(receipt.proveMs);
  return { response, receipt, body };
}

async function challenge(merchantUrl, q) {
  const body = JSON.stringify({ q });
  const res = await fetch(`${merchantUrl}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  const text = await res.text();
  return { res, body, required: parsePaymentRequired(res.headers, text), text };
}

// Manual proofs bypass client.fetch, so the client never marks those
// tickets spent locally. Track every manually-proved ticket and never
// pick it again — otherwise later scenarios reuse a burned nullifier and
// fail with nullifier_reused for harness reasons, not product reasons.
const manualTicketIds = new Set();
async function pickTicket(wallet) {
  const ticket = (await wallet.client.tickets()).find(
    (t) => t.status === "unspent" && t.leafIndex !== undefined && !manualTicketIds.has(t.id),
  );
  assert(ticket, "no fresh unspent ticket for manual proof");
  manualTicketIds.add(ticket.id);
  return ticket;
}
async function manualProof(wallet, payTo, q, { path = "/ask", method = "POST" } = {}) {
  const body = JSON.stringify({ q });
  const ticket = await pickTicket(wallet);
  const proved = await wallet.client.prove(ticket, payTo, { method, path, body });
  proveMs.push(proved.proveMs);
  return { body, ticket, proved };
}

function headerFor(required, proved, mutate) {
  const payload = structuredClone(proved.payload);
  const accepted = structuredClone(required.accepts[0]);
  const envelope = { x402Version: 2, resource: required.resource, accepted, payload };
  if (mutate) mutate(envelope);
  return base64EncodeJson(envelope);
}

async function postWithHeader(merchantUrl, body, header, { headerName = "PAYMENT-SIGNATURE", path = "/ask", method = "POST" } = {}) {
  const res = await fetch(`${merchantUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", [headerName]: header },
    ...(method === "GET" ? {} : { body }),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* keep */ }
  return { res, json, text };
}

const statsOf = async (url) => (await fetch(`${url}/__shadowpass/stats`)).json();
const batchesOf = async (url) => (await (await fetch(`${url}/__shadowpass/batches`)).json()).batches;
function recordFees(batches) {
  for (const b of batches ?? [])
    if (b.feeStroops) settleFees.push({ count: b.count, feeStroops: Number(b.feeStroops) });
}

// ---------------------------------------------------------------- setup
await initPoseidon();
const pool = new PoolClient({ poolId: POOL });
const M1 = await merchant("merchant-main");
pool.setSimulationSource(M1.payTo);
const poolAtStart = await pool.stats();
console.log(`pool at start: ${poolAtStart.nextLeafIndex} leaves, ${poolAtStart.totalRedeemed} redeemed`);
console.log(`local merchant main=${short(M1.payTo)} warmUpMs=${M1.warmMs}`);

const W = {};
const S = {}; // shared state across scenarios

// ------------------------------------------------- A. wallet & tickets (1-20)
const buyCase = (n, label, count, txCount) =>
  scenario(n, "Wallet & tickets", `Buy ${count} ticket(s) (wallet ${label})`,
    `${txCount} deposit tx(s), ${count} unspent`, async () => {
      W[label] = await makeWallet(`wallet-${label.toLowerCase()}`);
      const r = await W[label].client.buyTickets(count);
      const unspent = await W[label].client.unspentCount();
      assert(r.depositTxs.length === txCount, `expected ${txCount} txs, got ${r.depositTxs.length}`);
      assert(unspent === count, `unspent=${unspent}`);
      return {
        actual: `${count} unspent in ${r.depositTxs.length} tx(s), fees ${r.totalFeeStroops} stroops`,
        txs: r.depositTxs, wallets: [W[label].address],
      };
    });
await buyCase(1, "A", 1, 1);
await buyCase(2, "B", 31, 1); // just under the 32/tx contract cap
await buyCase(3, "C", 32, 1); // at cap
await buyCase(4, "D", 33, 2); // cap + 1 -> chunking
await buyCase(5, "E", 64, 2); // exact chunk multiple; main payment wallet
await buyCase(6, "F", 65, 3); // chunk multiple + 1

await scenario(7, "Wallet & tickets", "buyTickets rejects 0 / negative / fractional counts",
  "all throw before any deposit, no tickets created", async () => {
    const before = (await W.A.client.tickets()).length;
    const errors = [];
    for (const n of [0, -1, 1.5, Number.NaN]) {
      try { await W.A.client.buyTickets(n); errors.push(`${n}:accepted`); }
      catch (e) { errors.push(`${n}:rejected`); }
    }
    const after = (await W.A.client.tickets()).length;
    assert(errors.every((e) => e.endsWith("rejected")), errors.join(", "));
    assert(after === before, `ticket count ${before} -> ${after}`);
    return { actual: errors.join(", ") + `; tickets unchanged (${before})`, wallets: [W.A.address] };
  });

await scenario(8, "Wallet & tickets", "Unfunded wallet cannot buy (insufficient balance)",
  "buyTickets rejects, 0 unspent tickets activated", async () => {
    W.unfunded = await makeWallet("wallet-unfunded", { fund: false });
    let err = null;
    try { await W.unfunded.client.buyTickets(1); } catch (e) { err = e; }
    const tickets = await W.unfunded.client.tickets();
    assert(err, "buy unexpectedly succeeded");
    assert((await W.unfunded.client.unspentCount()) === 0, "unfunded wallet has unspent tickets");
    return {
      actual: `rejected (${String(err.message).slice(0, 100)}); 0 unspent, ` +
        `${tickets.filter((t) => t.status === "pending").length} pending ticket(s) left in store`,
      wallets: [W.unfunded.address],
    };
  });

await scenario(9, "Wallet & tickets", "Export backup from B, import into fresh wallet G",
  "all 31 tickets imported with leaf indices", async () => {
    W.G = await makeWallet("wallet-g");
    const backup = await W.B.client.exportBackup();
    const r = await W.G.client.importBackup(backup);
    assert(r.added === 31 && r.total === 31, `added=${r.added} total=${r.total}`);
    const withLeaf = (await W.G.client.tickets()).filter((t) => t.leafIndex !== undefined).length;
    assert(withLeaf === 31, `only ${withLeaf}/31 have leaf indices`);
    return { actual: `imported 31/31, all with leaf indices`, wallets: [W.B.address, W.G.address] };
  });

await scenario(10, "Wallet & tickets", "Re-importing the same backup adds nothing",
  "added=0, total unchanged (merge by commitment)", async () => {
    const backup = await W.B.client.exportBackup();
    const r = await W.G.client.importBackup(backup);
    assert(r.added === 0 && r.total === 31, `added=${r.added} total=${r.total}`);
    return { actual: "added=0, total=31", wallets: [W.G.address] };
  });

await scenario(11, "Wallet & tickets", "Backup with tampered commitment is rejected",
  "integrity check throws, store unchanged", async () => {
    const backup = JSON.parse(await W.B.client.exportBackup());
    backup.tickets[0].commitment = "00".repeat(32);
    let err = null;
    try { await W.G.client.importBackup(JSON.stringify(backup)); } catch (e) { err = e; }
    assert(err && /integrity/.test(err.message), `unexpected: ${err?.message}`);
    assert((await W.G.client.tickets()).length === 31, "store changed by rejected import");
    return { actual: `rejected: ${err.message}`, wallets: [W.G.address] };
  });

await scenario(12, "Wallet & tickets", "Backup with tampered ticket secret is rejected",
  "integrity check throws (commitment re-derived from secrets)", async () => {
    const backup = JSON.parse(await W.B.client.exportBackup());
    backup.tickets[1].k = (BigInt(backup.tickets[1].k) + 1n).toString();
    let err = null;
    try { await W.G.client.importBackup(JSON.stringify(backup)); } catch (e) { err = e; }
    assert(err && /integrity/.test(err.message), `unexpected: ${err?.message}`);
    return { actual: `rejected: ${err.message}`, wallets: [W.G.address] };
  });

await scenario(13, "Wallet & tickets", "Backup for a different pool is rejected",
  "pool mismatch throws", async () => {
    const backup = JSON.parse(await W.B.client.exportBackup());
    backup.pool = DEPLOYMENTS.previousPools[0].pool.contractId;
    let err = null;
    try { await W.G.client.importBackup(JSON.stringify(backup)); } catch (e) { err = e; }
    assert(err && /backup is for pool/.test(err.message), `unexpected: ${err?.message}`);
    return { actual: `rejected: ${err.message.slice(0, 110)}`, wallets: [W.G.address] };
  });

await scenario(14, "Wallet & tickets", "Malformed backups are rejected (bad JSON, wrong format, missing fields)",
  "all three throw, store unchanged", async () => {
    const cases = ["{not json", JSON.stringify({ format: "other", version: 1, pool: POOL, tickets: [] }),
      JSON.stringify({ format: "shadowpass-ticket-backup", version: 1, pool: POOL, tickets: [{ k: "1" }] })];
    const errors = [];
    for (const c of cases) {
      try { await W.G.client.importBackup(c); errors.push("accepted"); }
      catch (e) { errors.push(String(e.message).slice(0, 60)); }
    }
    assert(errors.every((e) => e !== "accepted"), errors.join(" | "));
    assert((await W.G.client.tickets()).length === 31, "store changed");
    return { actual: `3/3 rejected (${errors.join(" | ")})`, wallets: [W.G.address] };
  });

await scenario(15, "Wallet & tickets", "Spent status survives export/import (spent is terminal)",
  "ticket spent by B imports as spent into a fresh store", async () => {
    const pay = await ask(W.B, M1.url, "Spent-status backup check?");
    assert(pay.response.status === 200, `pay status ${pay.response.status}`);
    S.receiptB = pay.receipt;
    W.H = await makeWallet("wallet-h");
    const r = await W.H.client.importBackup(await W.B.client.exportBackup());
    const spent = (await W.H.client.tickets()).filter((t) => t.status === "spent");
    assert(r.added === 31 && spent.length === 1, `added=${r.added} spent=${spent.length}`);
    assert(spent[0].nullifierHash === pay.receipt.nullifierHash.replace(/^0x/, ""), "wrong ticket marked spent");
    return { actual: "31 imported, exactly the spent ticket is spent", wallets: [W.B.address, W.H.address] };
  });

await scenario(16, "Wallet & tickets", "Pending ticket whose deposit landed reconciles to unspent on sync",
  "crash-recovery: pending + commitment in leaves -> unspent with leaf index", async () => {
    // Simulate a crash after deposit confirmation but before activation:
    // a store holding wallet A's ticket as pending with no leaf index.
    const aTicket = (await W.A.client.tickets())[0];
    const store = new MemoryTicketStore(POOL, {
      version: 1, pool: POOL,
      tickets: [{ ...aTicket, status: "pending", leafIndex: undefined }],
      spends: [], leaves: [],
    });
    W.crash = await makeWallet("wallet-crash", { store });
    await W.crash.client.syncTree();
    const t = (await W.crash.client.tickets())[0];
    assert(t.status === "unspent" && t.leafIndex === aTicket.leafIndex,
      `status=${t.status} leaf=${t.leafIndex} expected unspent/${aTicket.leafIndex}`);
    return { actual: `pending -> unspent at leaf ${t.leafIndex} after sync`, wallets: [W.crash.address] };
  });

await scenario(17, "Wallet & tickets", "Pending ticket with no on-chain leaf stays unspendable",
  "sync does not activate it; fetch throws NoTicketsError", async () => {
    const ghost = generateTicket();
    const store = new MemoryTicketStore(POOL, {
      version: 1, pool: POOL, tickets: [ghost], spends: [], leaves: [],
    });
    W.ghost = await makeWallet("wallet-ghost", { store });
    await W.ghost.client.syncTree();
    const t = (await W.ghost.client.tickets())[0];
    assert(t.status === "pending", `status=${t.status}`);
    let err = null;
    try { await ask(W.ghost, M1.url, "Ghost ticket question?"); } catch (e) { err = e; }
    assert(err && err.code === "no_tickets", `unexpected: ${err?.message} code=${err?.code}`);
    return { actual: "stays pending after sync; NoTicketsError on fetch", wallets: [W.ghost.address] };
  });

await scenario(18, "Wallet & tickets", "Aged-out RPC window: fresh wallet syncs from leaf snapshot only",
  "events before snapshot ledger ignored; rebuilt root matches contract", async () => {
    const snap = parseLeafSnapshot(JSON.parse(readFileSync(SNAP_PATH, "utf8")), POOL);
    W.snap = await makeWallet("wallet-snap", {
      clientOpts: { snapshotLoader: fileSnapshotLoader(SNAP_PATH, POOL), eventFloorLedger: snap.ledger },
    });
    const tree = await W.snap.client.syncTree();
    const stats = await pool.stats();
    const root = tree.root().toString(16).padStart(64, "0");
    assert(root === stats.latestRoot || (await pool.isKnownRoot(root)), "root not latest/known");
    return {
      actual: `snapshot ${snap.leafCount} leaves to ledger ${snap.ledger} (generated ${snap.generatedAt}); ` +
        `synced root verified against contract (${stats.nextLeafIndex} leaves total)`,
      wallets: [W.snap.address],
    };
  });

await scenario(19, "Wallet & tickets", "Corrupt leaf snapshot does not brick tree sync",
  "sync falls back to deposit events and verifies root", async () => {
    const snap = parseLeafSnapshot(JSON.parse(readFileSync(SNAP_PATH, "utf8")), POOL);
    const corrupt = { ...snap, leaves: [...snap.leaves] };
    corrupt.leaves[0] = "ff".repeat(32);
    W.corrupt = await makeWallet("wallet-corrupt-snap", {
      clientOpts: { snapshotLoader: async () => corrupt },
    });
    const tree = await W.corrupt.client.syncTree();
    const stats = await pool.stats();
    const root = tree.root().toString(16).padStart(64, "0");
    assert(root === stats.latestRoot, "root mismatch after fallback");
    return { actual: "corrupt snapshot ignored, event sync verified root", wallets: [W.corrupt.address] };
  });

await scenario(20, "Wallet & tickets", "Concurrent buys from one wallet both land",
  "2 parallel buyTickets(5) -> 10 unspent, no lost/pending tickets", async () => {
    W.conc = await makeWallet("wallet-concurrent-buy");
    const settled = await Promise.allSettled([
      W.conc.client.buyTickets(5),
      W.conc.client.buyTickets(5),
    ]);
    await W.conc.client.syncTree().catch(() => {});
    const tickets = await W.conc.client.tickets();
    const unspent = tickets.filter((t) => t.status === "unspent").length;
    const pending = tickets.filter((t) => t.status === "pending").length;
    const outcomes = settled.map((s) => s.status).join("/");
    assert(settled.every((s) => s.status === "fulfilled") && unspent === 10 && pending === 0,
      `outcomes=${outcomes} unspent=${unspent} pending=${pending} ` +
      settled.filter((s) => s.status === "rejected").map((s) => String(s.reason?.message ?? s.reason).slice(0, 140)).join(" | "));
    return {
      actual: `both buys landed, 10 unspent`,
      txs: settled.flatMap((s) => s.value.depositTxs), wallets: [W.conc.address],
    };
  });

// ------------------------------------------------- B. payments (21-50)
await scenario(21, "Payments", "Unpaid request returns x402 v2 402 challenge",
  "402 + PAYMENT-REQUIRED header + shadow-pass accept for this pool/merchant", async () => {
    const { res, required } = await challenge(M1.url, "Is a home HIV test reliable?");
    assert(res.status === 402 && res.headers.get("payment-required"), `status ${res.status}`);
    const opt = required.accepts[0];
    assert(required.x402Version === 2 && opt.scheme === "shadow-pass" &&
      opt.network === "stellar:testnet" && opt.payTo === M1.payTo &&
      opt.amount === DENOMINATION.toString() && opt.extra.pool === POOL &&
      opt.extra.depth === 20, JSON.stringify(opt));
    return { actual: `402 v2, amount=${opt.amount}, pool/depth/payTo correct`, wallets: [M1.payTo] };
  });

await scenario(22, "Payments", "Client parses v1-style challenge (body JSON, maxAmountRequired)",
  "parsePaymentRequired normalizes v1 body to amount", async () => {
    const v1 = {
      x402Version: 1,
      resource: { url: `${M1.url}/ask` },
      accepts: [{
        scheme: "shadow-pass", network: "stellar:testnet",
        maxAmountRequired: DENOMINATION.toString(), asset: ASSET,
        payTo: M1.payTo, extra: { pool: POOL, denomination: DENOMINATION.toString(), depth: 20 },
      }],
    };
    const parsed = parsePaymentRequired(new Headers(), JSON.stringify(v1));
    assert(parsed && parsed.accepts[0].amount === DENOMINATION.toString(), "v1 amount not normalized");
    assert(parsed.accepts[0].maxTimeoutSeconds === 60, "default timeout not filled");
    return { actual: "v1 body parsed, amount normalized from maxAmountRequired" };
  });

await scenario(23, "Payments", "Valid payment: 200 + answer + disclaimer + PAYMENT-RESPONSE",
  "receipt ticketAccepted, settlement pending, proof hash matches", async () => {
    const r = await ask(W.E, M1.url, "Can I take ibuprofen with my blood pressure medication?");
    assert(r.response.status === 200 && r.body.answer && /canned/.test(r.body.disclaimer) &&
      /not medical advice/.test(r.body.disclaimer), `status ${r.response.status}`);
    const pr = parsePaymentResponse(r.response.headers);
    assert(pr && pr.ticketAccepted === true && pr.settlement === "pending" &&
      pr.proofHash === r.receipt.proofHash, JSON.stringify(pr));
    S.receiptE = r.receipt;
    S.bodyE = JSON.stringify({ q: "Can I take ibuprofen with my blood pressure medication?" });
    const s = await statsOf(M1.url);
    if (s.lastVerifyMs !== null) verifyMs.push(s.lastVerifyMs);
    return {
      actual: `200, proof ${r.receipt.proofHash.slice(0, 12)}…, prove ${r.receipt.proveMs}ms, verify ${s.lastVerifyMs}ms`,
      wallets: [W.E.address, M1.payTo],
    };
  });

await scenario(24, "Payments", "Legacy X-PAYMENT header is accepted",
  "200 via X-PAYMENT (x402 v1 envelope)", async () => {
    const r = await ask(W.E, M1.url, "Legacy header question?", { legacyHeader: true });
    assert(r.response.status === 200 && r.receipt.paymentHeaderName === "X-PAYMENT",
      `status ${r.response.status}`);
    return { actual: "200, header X-PAYMENT", wallets: [W.E.address] };
  });

await scenario(25, "Payments", "Replayed payment header is rejected",
  "402 nullifier_reused, reusedBlocked +1", async () => {
    const before = await statsOf(M1.url);
    const { res, json } = await postWithHeader(M1.url, S.bodyE, S.receiptE.paymentHeader);
    const after = await statsOf(M1.url);
    assert(res.status === 402 && json.error === "nullifier_reused", `status ${res.status} error ${json.error}`);
    assert(after.reusedBlocked === before.reusedBlocked + 1, "counter did not move");
    return { actual: `402 nullifier_reused, reusedBlocked ${before.reusedBlocked} -> ${after.reusedBlocked}` };
  });

await scenario(26, "Payments", "Concurrent replay of one fresh proof: exactly one served",
  "parallel identical headers -> one 200, one 402 nullifier_reused", async () => {
    const { required } = await challenge(M1.url, "Concurrent replay race?");
    const { body, proved, ticket } = await manualProof(W.E, M1.payTo, "Concurrent replay race?");
    const header = headerFor(required, proved);
    const [a, b] = await Promise.all([
      postWithHeader(M1.url, body, header),
      postWithHeader(M1.url, body, header),
    ]);
    const statuses = [a.res.status, b.res.status].sort();
    const errors = [a.json.error, b.json.error].filter(Boolean);
    ticket.status = "spent"; // manual spend: keep local state honest
    assert(statuses[0] === 200 && statuses[1] === 402 && errors.includes("nullifier_reused"),
      `statuses=${statuses} errors=${errors}`);
    return { actual: "one 200, one 402 nullifier_reused (reservation holds)", wallets: [W.E.address] };
  });

await scenario(27, "Payments", "Same proof with tampered body is rejected",
  "402 request_hash_mismatch", async () => {
    const { res, json } = await postWithHeader(
      M1.url, JSON.stringify({ q: "A different question entirely?" }), S.receiptE.paymentHeader);
    assert(res.status === 402 && json.error === "request_hash_mismatch",
      `status ${res.status} error ${json.error}`);
    return { actual: "402 request_hash_mismatch" };
  });

await scenario(28, "Payments", "Proof replayed to a different path (query string) is rejected",
  "402 request_hash_mismatch (path+query bound into requestHash)", async () => {
    const { res, json } = await postWithHeader(M1.url, S.bodyE, S.receiptE.paymentHeader,
      { path: "/ask?extra=1" });
    assert(res.status === 402 && json.error === "request_hash_mismatch",
      `status ${res.status} error ${json.error}`);
    return { actual: "402 request_hash_mismatch for /ask?extra=1" };
  });

await scenario(29, "Payments", "Proof presented with a different method is not served",
  "GET /ask with payment header -> not 200, no answer", async () => {
    const { res, json } = await postWithHeader(M1.url, S.bodyE, S.receiptE.paymentHeader,
      { method: "GET" });
    assert(res.status !== 200 && !json.answer, `status ${res.status}`);
    return { actual: `GET -> ${res.status}, no answer served` };
  });

await scenario(30, "Payments", "Proof made for a different merchant is rejected",
  "402 invalid_proof (merchant binding)", async () => {
    const wrong = Keypair.random();
    walletsGenerated.push({ label: "merchant-wrong (unfunded, binding only)", address: wrong.publicKey() });
    const { required } = await challenge(M1.url, "Wrong merchant?");
    const { body, proved } = await manualProof(W.E, wrong.publicKey(), "Wrong merchant?");
    const { res, json } = await postWithHeader(M1.url, body, headerFor(required, proved));
    assert(res.status === 402 && json.error === "invalid_proof", `status ${res.status} error ${json.error}`);
    return { actual: "402 invalid_proof", wallets: [W.E.address, wrong.publicKey()] };
  });

// One fresh manual proof reused (mutated) for the rejection battery 31-45:
// every mutation must be rejected before the nullifier is consumed, so the
// unmutated proof stays spendable until scenario 43 spends it.
S.battery = null;
async function battery() {
  if (!S.battery) {
    const q = "Rejection battery question?";
    const { required } = await challenge(M1.url, q);
    const { body, proved, ticket } = await manualProof(W.E, M1.payTo, q);
    S.battery = { q, required, body, proved, ticket };
  }
  return S.battery;
}
const rejectCase = (n, name, expectedError, mutate) =>
  scenario(n, "Payments", name, `402 ${expectedError}`, async () => {
    const b = await battery();
    const { res, json } = await postWithHeader(M1.url, b.body, headerFor(b.required, b.proved, mutate));
    assert(res.status === 402 && json.error === expectedError,
      `status ${res.status} error ${json.error}`);
    return { actual: `402 ${json.error}` };
  });

await rejectCase(31, "Unknown (random) root is rejected", "unknown_root",
  (e) => { e.payload.root = "0x" + "11".repeat(32); });

await scenario(32, "Payments", "Evicted/old snapshot root is rejected as unknown_root",
  "402 unknown_root for the published snapshot's root once evicted from the 64-root ring", async () => {
    const snap = parseLeafSnapshot(JSON.parse(readFileSync(SNAP_PATH, "utf8")), POOL);
    const snapRoot = new MerkleTree(20, snap.leaves.map((h) => BigInt("0x" + h)))
      .root().toString(16).padStart(64, "0");
    const known = await pool.isKnownRoot(snapRoot);
    const b = await battery();
    const { res, json } = await postWithHeader(M1.url, b.body,
      headerFor(b.required, b.proved, (e) => { e.payload.root = "0x" + snapRoot; }));
    if (!known) {
      assert(res.status === 402 && json.error === "unknown_root",
        `status ${res.status} error ${json.error}`);
      return { actual: `snapshot root ${snapRoot.slice(0, 12)}… evicted (is_known_root=false); 402 unknown_root` };
    }
    // Root still in ring: server must still reject because the proof was
    // made against the current root, not this one.
    assert(res.status === 402 && json.error === "invalid_proof",
      `status ${res.status} error ${json.error}`);
    return {
      actual: `snapshot root ${snapRoot.slice(0, 12)}… still in 64-root ring (is_known_root=true); ` +
        `proof against it rejected as invalid_proof. Eviction itself not yet reachable at current deposit rate`,
    };
  });

await scenario(33, "Payments", "Garbage payment header is rejected",
  "402 malformed_payment", async () => {
    const { res, json } = await postWithHeader(M1.url, JSON.stringify({ q: "x" }), "not-base64-json!!");
    assert(res.status === 402 && json.error === "malformed_payment", `status ${res.status} error ${json.error}`);
    return { actual: "402 malformed_payment" };
  });

await scenario(34, "Payments", "Base64 non-JSON and JSON-without-payload headers are rejected",
  "402 malformed_payment for both", async () => {
    const a = await postWithHeader(M1.url, JSON.stringify({ q: "x" }),
      Buffer.from("hello", "utf8").toString("base64"));
    const b = await postWithHeader(M1.url, JSON.stringify({ q: "x" }),
      base64EncodeJson({ x402Version: 2, accepted: {}, payload: {} }));
    assert(a.res.status === 402 && a.json.error === "malformed_payment", `a: ${a.res.status} ${a.json.error}`);
    assert(b.res.status === 402 && b.json.error === "malformed_payment", `b: ${b.res.status} ${b.json.error}`);
    return { actual: "both 402 malformed_payment" };
  });

await rejectCase(35, "Malformed root hex is rejected", "malformed_payment",
  (e) => { e.payload.root = "0xzz"; });
await rejectCase(36, "Malformed nullifier hex is rejected", "malformed_payment",
  (e) => { e.payload.nullifierHash = "0x1234"; });
await rejectCase(37, "Wrong requestHash value is rejected", "request_hash_mismatch",
  (e) => { e.payload.requestHash = "0x" + "44".repeat(32); });
await rejectCase(38, "Terms mismatch: amount", "payment_terms_mismatch",
  (e) => { e.accepted.amount = "999999"; });
await rejectCase(39, "Terms mismatch: payTo", "payment_terms_mismatch",
  (e) => { e.accepted.payTo = PROD_PAYTO; });
await rejectCase(40, "Terms mismatch: pool", "payment_terms_mismatch",
  (e) => { e.accepted.extra.pool = DEPLOYMENTS.previousPools[0].pool.contractId; });
await rejectCase(41, "Terms mismatch: network", "payment_terms_mismatch",
  (e) => { e.accepted.network = "stellar:pubnet"; });
await rejectCase(42, "Tampered proof point (pi_a + 1) is rejected", "invalid_proof",
  (e) => { e.payload.proof.pi_a[0] = (BigInt(e.payload.proof.pi_a[0]) + 1n).toString(); });

await scenario(43, "Payments", "Battery ticket still spendable after 12 rejected mutations; no-accepted envelope accepted",
  "200 with payload-only envelope (v1 style, no accepted/resource)", async () => {
    const b = await battery();
    const header = base64EncodeJson({ x402Version: 1, scheme: "shadow-pass", network: "stellar:testnet", payload: b.proved.payload });
    const { res, json } = await postWithHeader(M1.url, b.body, header);
    assert(res.status === 200 && json.answer, `status ${res.status} error ${json.error}`);
    b.ticket.status = "spent";
    return {
      actual: "200 — rejected mutations never consumed the nullifier; server accepts payload without accepted terms",
      wallets: [W.E.address],
    };
  });

await scenario(44, "Payments", "Concurrent spends from one wallet use distinct tickets",
  "3 parallel pays, 3 distinct nullifiers", async () => {
    const rs = await Promise.all([
      ask(W.E, M1.url, "Concurrent spend one?"),
      ask(W.E, M1.url, "Concurrent spend two?"),
      ask(W.E, M1.url, "Concurrent spend three?"),
    ]);
    assert(rs.every((r) => r.response.status === 200), `statuses ${rs.map((r) => r.response.status)}`);
    const nullifiers = new Set(rs.map((r) => r.receipt.nullifierHash));
    assert(nullifiers.size === 3, "concurrent spends reused a ticket");
    return { actual: "3 parallel 200s, distinct nullifiers", wallets: [W.E.address] };
  });

await scenario(45, "Payments", "Malformed proof points are rejected cleanly",
  "402 invalid_proof (not a 500)", async () => {
    const q = "Malformed points?";
    const { required } = await challenge(M1.url, q);
    const { body, proved } = await manualProof(W.E, M1.payTo, q);
    const header = headerFor(required, proved, (e) => {
      e.payload.proof.pi_a = ["1", "2", "1"];
      e.payload.proof.pi_c = ["3", "4", "1"];
    });
    const { res, json, text } = await postWithHeader(M1.url, body, header);
    assert(res.status === 402 && json.error === "invalid_proof",
      `status ${res.status} error ${json.error} body=${text.slice(0, 160)}`);
    return { actual: "402 invalid_proof" };
  });

await scenario(46, "Payments", "Unicode question pays and answers",
  "200, disclaimer present", async () => {
    const r = await ask(W.E, M1.url, "¿Cómo duermo mejor? 睡眠 😴 — café ☕");
    assert(r.response.status === 200 && r.body.answer && /not medical advice/.test(r.body.disclaimer),
      `status ${r.response.status}`);
    return { actual: "200 for unicode/emoji question", wallets: [W.E.address] };
  });

await scenario(47, "Payments", "Empty question does not consume a ticket",
  "400 without queueing the proof; ticket remains spendable", async () => {
    const before = await statsOf(M1.url);
    const unspentBefore = await W.B.client.unspentCount();
    const r = await ask(W.B, M1.url, "   ");
    const after = await statsOf(M1.url);
    const unspentAfter = await W.B.client.unspentCount();
    assert(r.response.status === 400, `status ${r.response.status}`);
    assert(after.waiting === before.waiting && after.validProofs === before.validProofs,
      `proof queued for an empty question: waiting ${before.waiting} -> ${after.waiting}, ` +
      `validProofs ${before.validProofs} -> ${after.validProofs}; client unspent ${unspentBefore} -> ${unspentAfter} ` +
      `(ticket burned at merchant, still shown unspent locally)`);
    return { actual: "400, nothing queued", wallets: [W.B.address] };
  });

await scenario(48, "Payments", "Oversized body (>1MB) is rejected cleanly",
  "413 or 402 with JSON error (not a 500)", async () => {
    const big = JSON.stringify({ q: "x".repeat(1_100_000) });
    const res = await fetch(`${M1.url}/ask`, {
      method: "POST", headers: { "content-type": "application/json" }, body: big,
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { /* html error page */ }
    assert(res.status === 413 || res.status === 402,
      `status ${res.status} content-type=${res.headers.get("content-type")} body=${text.slice(0, 160)}`);
    return { actual: `${res.status} ${json.error ?? ""}` };
  });

await scenario(49, "Payments", "Large-but-legal body (100KB question) pays",
  "200; requestHash binds the full body", async () => {
    const r = await ask(W.E, M1.url, `Fever advice? ${"detail ".repeat(14_000)}`);
    assert(r.response.status === 200 && r.receipt, `status ${r.response.status}`);
    return { actual: `200, prove ${r.receipt.proveMs}ms`, wallets: [W.E.address] };
  });

await scenario(50, "Payments", "Suggested questions + free endpoints carry the disclaimer",
  "questions list, canned/not-medical-advice disclaimer on / and /suggested-questions", async () => {
    const sq = await (await fetch(`${M1.url}/suggested-questions`)).json();
    const root = await (await fetch(`${M1.url}/`)).json();
    assert(Array.isArray(sq.questions) && sq.questions.length >= 4, "no questions");
    assert(/canned/.test(sq.disclaimer) && /not medical advice/.test(sq.disclaimer), "sq disclaimer weak");
    assert(/canned/.test(root.disclaimer), "root disclaimer missing");
    return { actual: `${sq.questions.length} questions, disclaimers present`, wallets: [M1.payTo] };
  });

// ------------------------------------------------- C. settlement & chain (51-70)
const MS = await merchant("merchant-settle"); // dedicated batch-size merchant
const settleCase = (n, count) =>
  scenario(n, "Settlement & chain", `Settle batch of exactly ${count}`,
    `${count} proof(s), 1 batch tx, merchant paid ${count} x 0.1 XLM`, async () => {
      for (let i = 0; i < count; i++) {
        const p = await ask(W.F, MS.url, `Batch of ${count}, question ${i}?`);
        assert(p.response.status === 200, `pay ${i} status ${p.response.status}`);
      }
      const r = await MS.pay.settleNow();
      assert(r.settled === count && r.batches.length === 1 && r.batches[0].count === count,
        JSON.stringify(r.batches));
      recordFees(r.batches);
      if (count === 3) S.batch3 = r.batches[0];
      return {
        actual: `batch of ${count}, fee ${r.batches[0].feeStroops} stroops`,
        txs: [r.batches[0].txHash], wallets: [W.F.address, MS.payTo],
      };
    });
await settleCase(51, 1);
await settleCase(52, 2);
await settleCase(53, 3);

await scenario(54, "Settlement & chain", "Draining a large queue respects the 3-proof batch cap",
  "main merchant queue drains in batches of <=3, waiting 0", async () => {
    const before = await statsOf(M1.url);
    assert(before.waiting >= 6, `only ${before.waiting} waiting`);
    const r = await M1.pay.settleNow();
    const after = await statsOf(M1.url);
    assert(after.waiting === 0 && r.settled === before.waiting,
      `settled ${r.settled}/${before.waiting} waiting=${after.waiting} dropped=${JSON.stringify(r.dropped)}`);
    assert(r.batches.every((b) => b.count >= 1 && b.count <= 3), "batch cap violated");
    recordFees(r.batches);
    return {
      actual: `settled ${r.settled} in ${r.batches.length} batches (${r.batches.map((b) => b.count).join("+")}), earned ${after.earnedSettled} XLM`,
      txs: r.batches.map((b) => b.txHash), wallets: [M1.payTo],
    };
  });

await scenario(55, "Settlement & chain", "Settle with empty queue is a no-op",
  "settled=0, no tx, waiting=0", async () => {
    const ME = await merchant("merchant-empty");
    const r = await ME.pay.settleNow();
    assert(r.settled === 0 && r.batches.length === 0 && r.waiting === 0, JSON.stringify(r));
    return { actual: "settled 0, waiting 0", wallets: [ME.payTo] };
  });

await scenario(56, "Settlement & chain", "Double-settle of one proof on-chain is rejected",
  "second redeem simulation fails NullifierAlreadySpent (#12)", async () => {
    const { proved, ticket } = await manualProof(W.F, MS.payTo, "Direct redeem double-settle?");
    const item = {
      proof: encodeProof(proved.payload.proof), root: proved.root,
      nullifierHash: proved.nullifierHash, requestHash: proved.requestHash,
    };
    const tx = await pool.redeemBatch(new KeypairSigner(MS.keypair), MS.payTo, [item]);
    if (tx.feeCharged) settleFees.push({ count: 1, feeStroops: Number(tx.feeCharged) });
    const chain = new StellarPoolChain({ poolId: POOL, payTo: MS.payTo, settler: new KeypairSigner(MS.keypair) });
    ticket.status = "spent";
    const simError = await chain.simulateRedeem([item]);
    assert(simError && /NullifierAlreadySpent|#12/.test(simError), `simError=${simError}`);
    S.directRedeem = { item, ticket };
    return { actual: `first redeem paid, second rejected: ${simError}`, txs: [tx.hash], wallets: [MS.payTo] };
  });

await scenario(57, "Settlement & chain", "Batch containing one bad proof fails atomically",
  "simulation fails; the good nullifier stays unspent on-chain", async () => {
    const { proved } = await manualProof(W.F, MS.payTo, "Atomic batch check?");
    const good = {
      proof: encodeProof(proved.payload.proof), root: proved.root,
      nullifierHash: proved.nullifierHash, requestHash: proved.requestHash,
    };
    const bad = { ...good, nullifierHash: "22".repeat(32) };
    const chain = new StellarPoolChain({ poolId: POOL, payTo: MS.payTo, settler: new KeypairSigner(MS.keypair) });
    const simError = await chain.simulateRedeem([good, bad]);
    assert(simError, "bad batch simulated as ok");
    assert((await pool.isSpent(good.nullifierHash)) === false, "good nullifier marked spent");
    S.atomicGood = good;
    return { actual: `atomic failure (${simError}); good ticket still unspent`, wallets: [MS.payTo] };
  });

await scenario(58, "Settlement & chain", "Server settle isolates a bad queued proof and pays the good one",
  "restart with [bad, good] queue: bad dropped with reason, good settled", async () => {
    let MQ = await merchant("merchant-queue-isolation");
    const p = await ask(W.F, MQ.url, "Queue isolation good proof?");
    assert(p.response.status === 200, `pay status ${p.response.status}`);
    const { keypair, queueFile, payTo } = MQ;
    stopMerchant(MQ);
    const state = JSON.parse(readFileSync(queueFile, "utf8"));
    assert(state.items.length === 1, `queue items=${state.items.length}`);
    const bad = { ...state.items[0], id: "q_bad_scenario58", nullifierHash: "22".repeat(32) };
    state.items.unshift(bad);
    writeFileSync(queueFile, JSON.stringify(state, null, 1) + "\n", { mode: 0o600 });
    MQ = await startMerchant("merchant-queue-isolation-restart", { keypair, queueFile });
    merchants.push(MQ);
    const boot = await MQ.pay.bootSettled;
    assert(boot.settled === 1 && boot.dropped.length === 1 && boot.waiting === 0,
      JSON.stringify(boot));
    const batches = await batchesOf(MQ.url);
    recordFees(batches);
    return {
      actual: `boot settle: settled ${boot.settled}, dropped ${boot.dropped.length} (${boot.dropped[0].reason}), waiting 0`,
      txs: batches.map((b) => b.txHash), wallets: [payTo],
    };
  });

await scenario(59, "Settlement & chain", "Auto-settle fires at threshold 3",
  "3 pays settle with no manual trigger", async () => {
    const MA = await merchant("merchant-auto", { settleThreshold: 3 });
    for (let i = 0; i < 3; i++) {
      const p = await ask(W.F, MA.url, `Auto-settle threshold question ${i}?`);
      assert(p.response.status === 200, `pay ${i} status ${p.response.status}`);
    }
    let s;
    for (let i = 0; i < 30; i++) {
      s = await statsOf(MA.url);
      if (s.waiting === 0 && s.batches >= 1) break;
      await sleep(2000);
    }
    assert(s.waiting === 0 && s.batches >= 1, `waiting=${s.waiting} batches=${s.batches}`);
    const batches = await batchesOf(MA.url);
    recordFees(batches);
    return {
      actual: `auto-settled ${batches.reduce((a, b) => a + b.count, 0)} proof(s), earned ${s.earnedSettled} XLM`,
      txs: batches.map((b) => b.txHash), wallets: [MA.payTo],
    };
  });

await scenario(60, "Settlement & chain", "Interval sweep settles a lone proof",
  "1 pay settles via 3s sweep, threshold disabled", async () => {
    const MI = await merchant("merchant-interval", { settleIntervalMs: 3000 });
    const p = await ask(W.F, MI.url, "Interval sweep question?");
    assert(p.response.status === 200, `pay status ${p.response.status}`);
    let s;
    for (let i = 0; i < 30; i++) {
      s = await statsOf(MI.url);
      if (s.waiting === 0 && s.batches >= 1) break;
      await sleep(2000);
    }
    assert(s.waiting === 0 && s.batches >= 1, `waiting=${s.waiting} batches=${s.batches}`);
    const batches = await batchesOf(MI.url);
    recordFees(batches);
    return { actual: "sweep settled the lone proof", txs: batches.map((b) => b.txHash), wallets: [MI.payTo] };
  });

await scenario(61, "Settlement & chain", "Boot settle pays proofs restored from the queue file",
  "restart with 1 queued proof -> settled before new paid requests", async () => {
    let MB = await merchant("merchant-boot");
    const p = await ask(W.F, MB.url, "Boot settle question?");
    assert(p.response.status === 200, `pay status ${p.response.status}`);
    const { keypair, queueFile, payTo } = MB;
    stopMerchant(MB);
    MB = await startMerchant("merchant-boot-restart", { keypair, queueFile });
    merchants.push(MB);
    const boot = await MB.pay.bootSettled;
    assert(boot.restored === 1 && boot.settled === 1 && boot.waiting === 0, JSON.stringify(boot));
    const batches = await batchesOf(MB.url);
    recordFees(batches);
    return {
      actual: `restored ${boot.restored}, settled ${boot.settled}, waiting 0`,
      txs: batches.map((b) => b.txHash), wallets: [payTo],
    };
  });

await scenario(62, "Settlement & chain", "Restored nullifier stays reserved after restart (bootSettle off)",
  "replay of restored proof -> 402 nullifier_reused; manual settle then pays", async () => {
    let MR = await merchant("merchant-restart-reserve");
    const q = "Restart reservation question?";
    const { required } = await challenge(MR.url, q);
    const { body, proved, ticket } = await manualProof(W.F, MR.payTo, q);
    const header = headerFor(required, proved);
    const first = await postWithHeader(MR.url, body, header);
    assert(first.res.status === 200, `first status ${first.res.status}`);
    ticket.status = "spent";
    const { keypair, queueFile, payTo } = MR;
    stopMerchant(MR);
    MR = await startDirectMerchant("merchant-restart-reserve-direct",
      { keypair, queueFile, bootSettle: false });
    merchants.push(MR);
    const replay = await postWithHeader(MR.url, body, header);
    assert(replay.res.status === 402 && replay.json.error === "nullifier_reused",
      `replay status ${replay.res.status} error ${replay.json.error}`);
    const r = await MR.pay.settleNow();
    assert(r.settled === 1 && r.waiting === 0, JSON.stringify(r));
    recordFees(r.batches);
    return {
      actual: "replay blocked after restart; manual settle paid the restored proof",
      txs: r.batches.map((b) => b.txHash), wallets: [payTo],
    };
  });

await scenario(63, "Settlement & chain", "Merchant stats counters move exactly with traffic",
  "one client fetch = requests +2, validProofs +1, waiting +1", async () => {
    const before = await statsOf(MS.url);
    const p = await ask(W.F, MS.url, "Stats accuracy question?");
    assert(p.response.status === 200, `pay status ${p.response.status}`);
    const after = await statsOf(MS.url);
    assert(after.requests === before.requests + 2, `requests ${before.requests}->${after.requests}`);
    assert(after.validProofs === before.validProofs + 1, "validProofs delta wrong");
    assert(after.waiting === before.waiting + 1, "waiting delta wrong");
    assert(after.payer === "unknown", `payer=${after.payer}`);
    const r = await MS.pay.settleNow();
    recordFees(r.batches);
    return {
      actual: `requests ${before.requests}->${after.requests}, valid ${before.validProofs}->${after.validProofs}, waiting ${before.waiting}->${after.waiting}, payer=unknown`,
      txs: r.batches.map((b) => b.txHash), wallets: [MS.payTo],
    };
  });

await scenario(64, "Settlement & chain", "Batches endpoint amounts match count x denomination",
  "every batch amountStroops == count x 1,000,000, tx hashes present", async () => {
    const batches = await batchesOf(MS.url);
    assert(batches.length >= 3, `batches=${batches.length}`);
    for (const b of batches) {
      assert(BigInt(b.amountStroops) === DENOMINATION * BigInt(b.count),
        `batch ${b.txHash} amount ${b.amountStroops} count ${b.count}`);
      assert(/^[0-9a-f]{64}$/.test(b.txHash), `bad tx hash ${b.txHash}`);
      assert(b.nullifierHashes.length === b.count, "nullifier list length mismatch");
    }
    return { actual: `${batches.length} batches, amounts exact`, wallets: [MS.payTo] };
  });

await scenario(65, "Settlement & chain", "Settlement fee for a batch of 3 stays near the measured ~9.4% of ticket value",
  "fee < 15% of 0.3 XLM batch value (README measured ~0.0094 XLM/proof)", async () => {
    assert(S.batch3?.feeStroops, "no batch-of-3 fee recorded");
    const fee = Number(S.batch3.feeStroops);
    const pct = (fee / (3 * Number(DENOMINATION))) * 100;
    assert(pct < 15, `fee ${fee} stroops = ${pct.toFixed(1)}% of batch value`);
    return {
      actual: `batch-of-3 fee ${fee} stroops = ${(fee / 3 / 1e7).toFixed(4)} XLM/proof (${pct.toFixed(1)}% of ticket)`,
      txs: [S.batch3.txHash],
    };
  });

await scenario(66, "Settlement & chain", "is_spent answers both ways on-chain",
  "settled nullifier true, fresh ticket nullifier false", async () => {
    const spent = await pool.isSpent(S.directRedeem.item.nullifierHash);
    const fresh = (await W.F.client.tickets()).filter((t) => t.status === "unspent").pop();
    const unspent = await pool.isSpent(fresh.nullifierHash);
    assert(spent === true && unspent === false, `spent=${spent} unspent=${unspent}`);
    return { actual: "settled=true, unspent=false" };
  });

await scenario(67, "Settlement & chain", "is_known_root answers both ways on-chain",
  "latest root true, random root false", async () => {
    const latest = await pool.latestRoot();
    assert((await pool.isKnownRoot(latest)) === true, "latest root unknown");
    assert((await pool.isKnownRoot("33".repeat(32))) === false, "random root known");
    return { actual: `latest ${latest.slice(0, 12)}… known, random unknown` };
  });

await scenario(68, "Settlement & chain", "Deposit events paginate to the full leaf set and rebuild the root",
  "event leaves == nextLeafIndex; rebuilt root == latest_root", async () => {
    const stats = await pool.stats();
    const { leaves } = await pool.fetchDepositLeaves({ knownLeafCount: 0 });
    assert(leaves.size === stats.nextLeafIndex,
      `events ${leaves.size} vs nextLeafIndex ${stats.nextLeafIndex} (early leaves may have aged out of RPC retention)`);
    const ordered = [...leaves.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => BigInt("0x" + v));
    const root = new MerkleTree(20, ordered).root().toString(16).padStart(64, "0");
    assert(root === stats.latestRoot, "rebuilt root mismatch");
    return {
      actual: `${stats.totalDeposits} deposits, ${stats.totalRedeemed} redeemed, ${leaves.size} event leaves, root rebuilds exactly`,
    };
  });

await scenario(69, "Settlement & chain", "Two-merchant race: one ticket, two merchants, only first settler paid",
  "both accept pre-settlement; first settle pays, second drops (documented limit)", async () => {
    const MA = await merchant("merchant-race-a");
    const MB = await merchant("merchant-race-b");
    const q = "Two-merchant race question?";
    const ticket = await pickTicket(W.F);
    const provedA = await W.F.client.prove(ticket, MA.payTo, { method: "POST", path: "/ask", body: JSON.stringify({ q }) });
    const provedB = await W.F.client.prove(ticket, MB.payTo, { method: "POST", path: "/ask", body: JSON.stringify({ q }) });
    proveMs.push(provedA.proveMs, provedB.proveMs);
    const body = JSON.stringify({ q });
    const headA = headerFor((await challenge(MA.url, q)).required, provedA);
    const headB = headerFor((await challenge(MB.url, q)).required, provedB);
    const ra = await postWithHeader(MA.url, body, headA);
    const rb = await postWithHeader(MB.url, body, headB);
    ticket.status = "spent";
    assert(ra.res.status === 200 && rb.res.status === 200,
      `accept statuses ${ra.res.status}/${rb.res.status}`);
    const settleA = await MA.pay.settleNow();
    const settleB = await MB.pay.settleNow();
    recordFees(settleA.batches);
    assert(settleA.settled === 1, `A settled ${settleA.settled}`);
    assert(settleB.settled === 0 && settleB.dropped.length === 1 && settleB.waiting === 0,
      `B settled=${settleB.settled} dropped=${JSON.stringify(settleB.dropped)} waiting=${settleB.waiting}`);
    return {
      actual: `both served the answer; A settled 1, B dropped 1 (${settleB.dropped[0].reason}) — ` +
        `second merchant served for free, as documented`,
      txs: settleA.batches.map((b) => b.txHash), wallets: [MA.payTo, MB.payTo],
    };
  });

await scenario(70, "Settlement & chain", "Public settle endpoint settles, second call is a no-op",
  "POST /__shadowpass/settle -> settled 1, then settled 0", async () => {
    const p = await ask(W.F, MS.url, "Settle endpoint question?");
    assert(p.response.status === 200, `pay status ${p.response.status}`);
    const first = await (await fetch(`${MS.url}/__shadowpass/settle`, { method: "POST" })).json();
    const second = await (await fetch(`${MS.url}/__shadowpass/settle`, { method: "POST" })).json();
    assert(first.settled === 1 && second.settled === 0 && second.waiting === 0,
      `first=${first.settled} second=${second.settled}`);
    recordFees(first.batches);
    return {
      actual: "endpoint settled 1, repeat call settled 0 (unauthenticated by demo design, pays only the merchant)",
      txs: first.batches.map((b) => b.txHash), wallets: [MS.payTo],
    };
  });

// ------------------------------------------------- D. crypto & encoding (71-85)
await scenario(71, "Crypto & encoding", "Poseidon JS outputs match shared test vectors",
  "all vectors exact", async () => {
    const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/poseidon.json"), "utf8"));
    for (const vec of v.vectors)
      assert(poseidon2(BigInt(vec.inputs[0]), BigInt(vec.inputs[1])).toString() === vec.output,
        `poseidon(${vec.inputs}) mismatch`);
    return { actual: `${v.vectors.length}/${v.vectors.length} Poseidon vectors exact` };
  });

await scenario(72, "Crypto & encoding", "merchantHash matches shared vectors",
  "all vectors exact", async () => {
    const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/encoding.json"), "utf8"));
    for (const vec of v.merchantHash)
      assert(merchantHash(vec.address).toString() === vec.merchantHash, `${vec.address} mismatch`);
    return { actual: `${v.merchantHash.length}/${v.merchantHash.length} merchantHash vectors exact` };
  });

await scenario(73, "Crypto & encoding", "requestHash matches shared vectors",
  "all vectors exact, hex form agrees", async () => {
    const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/encoding.json"), "utf8"));
    for (const vec of v.requestHash) {
      const out = requestHash(vec.method, vec.path, new TextEncoder().encode(vec.body));
      assert(out.toString() === vec.requestHash, `${vec.method} ${vec.path} mismatch`);
      assert(be32(out) === vec.requestHashHex.replace(/^0x/, ""), "hex form mismatch");
    }
    return { actual: `${v.requestHash.length}/${v.requestHash.length} requestHash vectors exact` };
  });

await scenario(74, "Crypto & encoding", "Domain separation: merchant/request/nullifier hashes cannot collide by construction",
  "same address bytes hashed under tags 1/2/3 give three distinct values", async () => {
    const mh = merchantHash(M1.payTo);
    const rh = requestHash("POST", "/ask", new TextEncoder().encode(M1.payTo));
    const nh = nullifierHashOf(12345n);
    assert(mh !== rh && mh !== nh && rh !== nh, "hash collision across domains");
    // Tag check: merchantHash = Poseidon(Poseidon(hi,lo),2); flipping the
    // tag must change the result (no tag-free aliasing).
    const inner = poseidon2(111n, 222n);
    assert(poseidon2(inner, 1n) !== poseidon2(inner, 2n) &&
      poseidon2(inner, 2n) !== poseidon2(inner, 3n), "domain tags alias");
    return { actual: "tags 1/2/3 produce distinct hashes for identical inner values" };
  });

await scenario(75, "Crypto & encoding", "Commitment/nullifier derivation: same k, different s",
  "same nullifierHash, different commitments; deterministic from secrets", async () => {
    const t1 = ticketFromSecrets(987654321n, 111n, 0);
    const t2 = ticketFromSecrets(987654321n, 222n, 1);
    const t1again = ticketFromSecrets(987654321n, 111n, 0);
    assert(t1.nullifierHash === t2.nullifierHash, "nullifier depends on s");
    assert(t1.commitment !== t2.commitment, "commitment ignores s");
    assert(t1.commitment === t1again.commitment && t1.nullifierHash === t1again.nullifierHash,
      "derivation not deterministic");
    assert(be32(commitmentOf(987654321n, 111n)) === t1.commitment, "commitmentOf disagrees");
    return { actual: "nullifier = Poseidon(k,1) only; commitment binds (k,s); deterministic" };
  });

// Per-public-input tampering against the battery proof (already spent on
// the merchant, still a valid Groth16 proof for off-chain verification).
async function batterySignals() {
  const b = await battery();
  return {
    proof: b.proved.payload.proof,
    signals: [
      BigInt("0x" + b.proved.root).toString(),
      BigInt("0x" + b.proved.nullifierHash).toString(),
      BigInt("0x" + b.proved.merchantHash).toString(),
      BigInt("0x" + b.proved.requestHash).toString(),
    ],
  };
}
const vk = JSON.parse(readFileSync(VK_PATH, "utf8"));
const tamperSignal = (n, name, index) =>
  scenario(n, "Crypto & encoding", name, "snarkjs verify returns false", async () => {
    const { proof, signals } = await batterySignals();
    const good = await snarkjs.groth16.verify(vk, signals, proof);
    const tampered = [...signals];
    tampered[index] = (BigInt(tampered[index]) + 1n).toString();
    const bad = await snarkjs.groth16.verify(vk, tampered, proof).catch(() => false);
    assert(good === true && bad === false, `good=${good} tampered=${bad}`);
    return { actual: "valid proof verifies; tampered public input rejected" };
  });
await tamperSignal(76, "Proof tamper: root public input", 0);
await tamperSignal(77, "Proof tamper: nullifierHash public input", 1);
await tamperSignal(78, "Proof tamper: merchantHash public input", 2);
await tamperSignal(79, "Proof tamper: requestHash public input", 3);

await scenario(80, "Crypto & encoding", "Proof fails under a wrong verification key",
  "mutated VK IC -> verify false (or clean throw)", async () => {
    const { proof, signals } = await batterySignals();
    const wrongVk = structuredClone(vk);
    wrongVk.IC[1][0] = (BigInt(wrongVk.IC[1][0]) + 1n).toString();
    const bad = await snarkjs.groth16.verify(wrongVk, signals, proof).catch(() => false);
    assert(bad === false, "proof verified under wrong VK");
    return { actual: "rejected under mutated VK" };
  });

await scenario(81, "Crypto & encoding", "Merkle tree matches shared root vectors (incl. empty)",
  "all merkle.json roots exact at depth 20", async () => {
    const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/merkle.json"), "utf8"));
    const entries = Object.entries(v.rootsAfterLeaves ?? {});
    assert(entries.length > 0, `no rootsAfterLeaves in merkle.json (keys: ${Object.keys(v)})`);
    for (const [count, root] of entries) {
      const leaves = v.commitments.slice(0, Number(count)).map((h) => BigInt("0x" + h));
      const tree = new MerkleTree(v.depth ?? 20, leaves);
      assert(be32(tree.root()) === String(root).replace(/^0x/, "").padStart(64, "0"),
        `root mismatch after ${count} leaves`);
    }
    return { actual: `${entries.length}/${entries.length} Merkle roots exact (0/1/2/3/5/8 leaves)` };
  });

await scenario(82, "Crypto & encoding", "Merkle paths verify for first / middle / last leaf",
  "path recomputation reaches the tree root for indices 0, mid, last", async () => {
    const leaves = Array.from({ length: 37 }, (_, i) => poseidon2(BigInt(i + 1), 7n));
    const tree = new MerkleTree(20, leaves);
    for (const idx of [0, 18, 36]) {
      const p = tree.path(idx);
      let cur = leaves[idx];
      for (let d = 0; d < 20; d++)
        cur = p.pathIndices[d] === 0 ? poseidon2(cur, p.pathElements[d]) : poseidon2(p.pathElements[d], cur);
      assert(cur === tree.root() && p.root === tree.root(), `path ${idx} does not reach root`);
    }
    let err = null;
    try { tree.path(37); } catch (e) { err = e; }
    assert(err, "out-of-range path accepted");
    return { actual: "paths 0/18/36 verify; index 37 rejected" };
  });

await scenario(83, "Crypto & encoding", "be32/fromBe32 round-trip incl. 0 and field-sized values",
  "exact round-trip, 64-char lowercase hex", async () => {
    for (const x of [0n, 1n, 255n, 2n ** 200n + 12345n]) {
      const hex = be32(x);
      assert(/^[0-9a-f]{64}$/.test(hex), `bad hex ${hex}`);
      assert(fromBe32(hex) === x && fromBe32("0x" + hex) === x, `round-trip failed for ${x}`);
    }
    return { actual: "round-trip exact for 0, 1, 255, 2^200+12345" };
  });

await scenario(84, "Crypto & encoding", "Soroban proof encoding shape (G1 64B, G2 128B, swapped pairs)",
  "a/c 128 hex chars, b 256 hex chars, b starts with x_c1", async () => {
    const { proof } = await batterySignals();
    const enc = encodeProof(proof);
    assert(/^[0-9a-f]{128}$/.test(enc.a) && /^[0-9a-f]{128}$/.test(enc.c), "G1 length wrong");
    assert(/^[0-9a-f]{256}$/.test(enc.b), "G2 length wrong");
    assert(enc.b.startsWith(be32(BigInt(proof.pi_b[0][1]))), "G2 pair order not swapped (c1 first)");
    assert(enc.a.startsWith(be32(BigInt(proof.pi_a[0]))), "G1 x mismatch");
    return { actual: "a/c 64B, b 128B, G2 c1-before-c0 as CAP-0074 expects" };
  });

await scenario(85, "Crypto & encoding", "proofHash is deterministic and proof-sensitive",
  "same proof same hash; tampered proof different hash", async () => {
    const { proof } = await batterySignals();
    const h1 = proofHashOf(proof);
    const h2 = proofHashOf(structuredClone(proof));
    const tampered = structuredClone(proof);
    tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
    assert(h1 === h2 && h1 !== proofHashOf(tampered), "proofHash unstable or insensitive");
    assert(/^[0-9a-f]{64}$/.test(h1), "proofHash shape wrong");
    return { actual: `stable hash ${h1.slice(0, 12)}…, changes on tamper` };
  });

// ------------------------------------------------- E. web & production (86-100)
await scenario(86, "Web & production", "All 5 production web routes return 200",
  "/, /app, /app/demo, /app/merchant, /app/chain = 200", async () => {
    const codes = [];
    for (const p of ["/", "/app", "/app/demo", "/app/merchant", "/app/chain"]) {
      const res = await fetch(PROD_WEB + p);
      codes.push(`${p}=${res.status}`);
      assert(res.status === 200, `${p} -> ${res.status}`);
    }
    return { actual: codes.join(" ") };
  });

await scenario(87, "Web & production", "Landing page carries live pool, price, GitHub and demo-video links",
  "HTML contains 0.1 XLM, pool id prefix, github.com/cryptolover10k/shadow-pass, youtu.be link", async () => {
    const html = await (await fetch(PROD_WEB + "/")).text();
    const checks = {
      price: html.includes("0.1"),
      pool: html.includes(POOL.slice(0, 12)),
      github: html.includes("github.com/cryptolover10k/shadow-pass"),
      video: /youtu\.be\//.test(html),
    };
    assert(Object.values(checks).every(Boolean), JSON.stringify(checks));
    return { actual: `all present (${Object.keys(checks).join(", ")})` };
  });

await scenario(88, "Web & production", "Published leaf snapshot is fresh (<48h, daily Action)",
  "live snapshot generatedAt within 48h of now", async () => {
    const res = await fetch(`${PROD_WEB}/leaves/${POOL}.json`);
    assert(res.status === 200, `snapshot http ${res.status}`);
    const snap = parseLeafSnapshot(await res.json(), POOL);
    const ageHours = (Date.now() - Date.parse(snap.generatedAt)) / 3_600_000;
    S.liveSnap = snap;
    assert(ageHours < 48,
      `snapshot is ${ageHours.toFixed(1)}h old (generated ${snap.generatedAt}, ${snap.leafCount} leaves to ledger ${snap.ledger}); ` +
      `daily snapshot Action has not landed since then — RPC retention (~7 days) will strand fresh wallets if this continues`);
    return { actual: `${snap.leafCount} leaves, ${ageHours.toFixed(1)}h old` };
  });

await scenario(89, "Web & production", "Live snapshot leaves + newer events rebuild the contract root",
  "fresh-wallet sync path from the published snapshot verifies", async () => {
    const snap = S.liveSnap ?? parseLeafSnapshot(
      await (await fetch(`${PROD_WEB}/leaves/${POOL}.json`)).json(), POOL);
    const w = await makeWallet("wallet-live-snap", {
      clientOpts: { snapshotUrl: `${PROD_WEB}/leaves/${POOL}.json`, eventFloorLedger: snap.ledger },
    });
    const tree = await w.client.syncTree();
    const stats = await pool.stats();
    const root = tree.root().toString(16).padStart(64, "0");
    assert(root === stats.latestRoot || (await pool.isKnownRoot(root)), "root not latest/known");
    return {
      actual: `live snapshot (${snap.leafCount} leaves, generated ${snap.generatedAt}) + events from ledger ${snap.ledger} ` +
        `rebuild a root the contract knows (${stats.nextLeafIndex} leaves total)`,
      wallets: [w.address],
    };
  });

await scenario(90, "Web & production", "Production merchant health: ok, current pool, recorded payTo",
  "ok=true, pool and payTo match deployments", async () => {
    const t0 = Date.now();
    const h = await (await fetch(`${PROD_MERCHANT}/health`)).json();
    assert(h.ok && h.pool === POOL && h.payTo === PROD_PAYTO, JSON.stringify(h));
    return {
      actual: `ok in ${Date.now() - t0}ms, payTo ${short(h.payTo)}, pool ${short(h.pool)}, waiting=${h.waiting}, bootSettling=${h.bootSettling}`,
      wallets: [PROD_PAYTO],
    };
  });

await scenario(91, "Web & production", "Production merchant stats shape + payer unknown",
  "denomination 1,000,000 stroops, payer=unknown, counters numeric", async () => {
    const s = await statsOf(PROD_MERCHANT);
    assert(s.payTo === PROD_PAYTO && s.pool === POOL && s.payer === "unknown" &&
      s.denominationStroops === DENOMINATION.toString() && typeof s.waiting === "number",
      JSON.stringify(s).slice(0, 220));
    return {
      actual: `requests=${s.requests} valid=${s.validProofs} waiting=${s.waiting} batches=${s.batches} earned=${s.earnedSettled} XLM payer=unknown`,
      wallets: [PROD_PAYTO],
    };
  });

await scenario(92, "Web & production", "Production 402 challenge: https resource, current terms",
  "402, https resource URL, amount/pool/payTo current", async () => {
    const { res, required } = await challenge(PROD_MERCHANT, "Production challenge check?");
    assert(res.status === 402, `status ${res.status}`);
    const opt = required.accepts[0];
    assert(required.resource.url.startsWith("https://"), `resource ${required.resource.url}`);
    assert(opt.amount === DENOMINATION.toString() && opt.extra.pool === POOL && opt.payTo === PROD_PAYTO,
      JSON.stringify(opt));
    return { actual: `402, resource=${required.resource.url}, terms current`, wallets: [PROD_PAYTO] };
  });

await scenario(93, "Web & production", "Production CORS: web origin allowed, foreign origin not echoed",
  "preflight from shadowpass.govmind.xyz echoes origin; evil origin does not get echo", async () => {
    const preflight = (origin) => fetch(`${PROD_MERCHANT}/ask`, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,payment-signature",
      },
    });
    const good = await preflight(PROD_WEB);
    const evil = await preflight("https://evil.example");
    const goodOrigin = good.headers.get("access-control-allow-origin");
    const evilOrigin = evil.headers.get("access-control-allow-origin");
    assert(good.status === 204 && goodOrigin === PROD_WEB,
      `good preflight ${good.status} allow-origin=${goodOrigin}`);
    assert(/payment-signature/.test(good.headers.get("access-control-allow-headers") ?? ""),
      "payment-signature not allowed");
    assert(evilOrigin !== "https://evil.example", `foreign origin echoed: ${evilOrigin}`);
    return { actual: `web origin echoed with payment headers; foreign origin gets allow-origin=${evilOrigin}` };
  });

await scenario(94, "Web & production", "Prover circuit assets serve from production web",
  "wasm + zkey 200, >1MB each", async () => {
    const out = [];
    for (const p of ["/circuits/ticket_spend.wasm", "/circuits/ticket_spend.zkey"]) {
      const res = await fetch(PROD_WEB + p);
      const buf = await res.arrayBuffer();
      assert(res.status === 200 && buf.byteLength > 1_000_000, `${p} ${res.status} ${buf.byteLength}`);
      out.push(`${p.split("/").pop()} ${(buf.byteLength / 1e6).toFixed(1)}MB`);
    }
    return { actual: out.join(", ") };
  });

await scenario(95, "Web & production", "OG image, favicon and PWA manifest serve",
  "og.png, icon, manifest = 200", async () => {
    const out = [];
    for (const p of ["/og.png", "/icon.png", "/manifest.webmanifest"]) {
      const res = await fetch(PROD_WEB + p);
      out.push(`${p}=${res.status}`);
      assert(res.status === 200, `${p} -> ${res.status}`);
    }
    return { actual: out.join(" ") };
  });

await scenario(96, "Web & production", "GitHub repo README (raw, logged-out) resolves and names the live app",
  "raw README 200, contains shadowpass.govmind.xyz and pool id", async () => {
    const res = await fetch("https://raw.githubusercontent.com/cryptolover10k/shadow-pass/main/README.md");
    const text = await res.text();
    assert(res.status === 200, `raw README ${res.status}`);
    assert(text.includes("shadowpass.govmind.xyz") && text.includes(POOL.slice(0, 12)),
      "README missing live app / pool");
    S.readme = text;
    return { actual: `raw README 200 (${text.split("\n").length} lines), live app + pool named` };
  });

await scenario(97, "Web & production", "Recorded chain-evidence tx links in README resolve on stellar.expert",
  "first 3 distinct explorer tx links return 200", async () => {
    const readme = S.readme ?? readFileSync(join(ROOT, "README.md"), "utf8");
    const hashes = [...new Set(
      [...readme.matchAll(/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})/g)].map((m) => m[1]),
    )].slice(0, 3);
    assert(hashes.length === 3, `only ${hashes.length} tx links found`);
    const codes = [];
    for (const h of hashes) {
      const res = await fetch(explorer(h), { redirect: "follow" });
      codes.push(`${h.slice(0, 8)}=${res.status}`);
      assert(res.status === 200, `${h} -> ${res.status}`);
    }
    return { actual: codes.join(" ") };
  });

await scenario(98, "Web & production", "README headline numbers are dated or still true vs live pool",
  "pool-count claim carries a date; denomination/depth claims match contract", async () => {
    const readme = S.readme ?? readFileSync(join(ROOT, "README.md"), "utf8");
    const stats = await pool.stats();
    const unspent = stats.nextLeafIndex - stats.totalRedeemed;
    const claim = readme.match(/(\d+) tickets deposited, (\d+) redeemed, \*\*(\d+) unspent/);
    assert(claim, "pool-count claim not found in README");
    const dated = /re-checked \d{4}-\d{2}-\d{2}/.test(readme) || /as of \d{4}-\d{2}-\d{2}/i.test(readme);
    const stillTrue = Number(claim[1]) === stats.nextLeafIndex &&
      Number(claim[2]) === stats.totalRedeemed && Number(claim[3]) === unspent;
    assert(dated || stillTrue,
      `README claims ${claim[1]} deposited/${claim[2]} redeemed/${claim[3]} unspent with no date; ` +
      `live pool is ${stats.nextLeafIndex}/${stats.totalRedeemed}/${unspent}`);
    assert(readme.includes("0.1 XLM") && DENOMINATION === 1_000_000n, "denomination claim mismatch");
    return {
      actual: `README claim ${claim[1]}/${claim[2]}/${claim[3]} is ${stillTrue ? "still exact" : "dated history"}; ` +
        `live pool ${stats.nextLeafIndex} deposited, ${stats.totalRedeemed} redeemed, ${unspent} unspent`,
    };
  });

await scenario(99, "Web & production", "verify:evidence passes from public sources (no keys)",
  "evidence/verify.mjs exits 0, all checks pass", async () => {
    let out = "";
    let code = 0;
    try {
      out = execFileSync("node", ["evidence/verify.mjs"], { cwd: ROOT, encoding: "utf8", timeout: 300_000 });
    } catch (e) {
      code = e.status ?? 1;
      out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    }
    const tail = out.trim().split("\n").slice(-6).join(" | ");
    const failLines = out.split("\n").filter((l) => /FAIL|✗|✘/.test(l)).slice(0, 4);
    assert(code === 0, `exit ${code}; ${failLines.join(" | ") || tail}`);
    return { actual: tail.slice(0, 220) };
  });

await scenario(100, "Web & production", "Production paid flow: fresh wallet syncs, buys 3, pays 3, auto-settles",
  "3 paid on production merchant, new settlement batch lands", async () => {
    const snap = parseLeafSnapshot(JSON.parse(readFileSync(SNAP_PATH, "utf8")), POOL);
    const w = await makeWallet("wallet-prod-flow", {
      clientOpts: { snapshotLoader: fileSnapshotLoader(SNAP_PATH, POOL), eventFloorLedger: snap.ledger },
    });
    const buy = await w.client.buyTickets(3);
    const before = await statsOf(PROD_MERCHANT);
    for (let i = 0; i < 3; i++) {
      const r = await ask(w, PROD_MERCHANT, `100-scenario production question ${i}?`);
      assert(r.response.status === 200, `prod pay ${i} status ${r.response.status}`);
    }
    let s;
    for (let i = 0; i < 45; i++) {
      s = await statsOf(PROD_MERCHANT);
      if (s.batches > before.batches && s.waiting <= before.waiting) break;
      await sleep(2000);
    }
    assert(s.batches > before.batches,
      `no new batch (before=${before.batches} after=${s.batches} waiting=${s.waiting})`);
    if (s.lastVerifyMs !== null) verifyMs.push(s.lastVerifyMs);
    const batches = await batchesOf(PROD_MERCHANT);
    const latest = batches[batches.length - 1];
    recordFees([latest]);
    return {
      actual: `bought 3 (snapshot-synced), paid 3 on production, batches ${before.batches} -> ${s.batches}, lastVerifyMs=${s.lastVerifyMs}`,
      txs: [...buy.depositTxs, latest.txHash], wallets: [w.address, PROD_PAYTO],
    };
  });

// ---------------------------------------------------------------- report
for (const m of merchants) stopMerchant(m);
writeFileSync(join(LOCAL, "secrets.json"), JSON.stringify(secretBook, null, 2), { mode: 0o600 });
chmodSync(join(LOCAL, "secrets.json"), 0o600);

const passed = results.filter((r) => r.pass).length;
const failures = results.filter((r) => !r.pass);
const runtimeMs = Date.now() - runStarted;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const poolAtEnd = await pool.stats().catch(() => null);
const summary = {
  ranAt: new Date().toISOString(),
  date: "2026-12-21",
  total: results.length,
  passed,
  failed: failures.length,
  runtimeMs,
  walletsGenerated: walletsGenerated.length,
  pool: POOL,
  poolAtStart: { leaves: poolAtStart.nextLeafIndex, redeemed: poolAtStart.totalRedeemed },
  poolAtEnd: poolAtEnd
    ? { leaves: poolAtEnd.nextLeafIndex, redeemed: poolAtEnd.totalRedeemed }
    : null,
  proveMs: proveMs.length
    ? { n: proveMs.length, min: Math.min(...proveMs), median: median(proveMs), max: Math.max(...proveMs) }
    : null,
  verifyMs: verifyMs.length
    ? { n: verifyMs.length, min: Math.min(...verifyMs), median: median(verifyMs), max: Math.max(...verifyMs) }
    : null,
  settleFees,
  wallets: walletsGenerated,
  results,
};
writeFileSync(join(ROOT, "docs/scenarios-100-results.json"), JSON.stringify(summary, null, 2) + "\n");

// Severity + recommendation per known failure mode. Anything unmapped is
// reported as Medium with a generic recommendation — never silently dropped.
const FINDING_META = {
  19: { severity: "Medium", title: "Corrupt leaf snapshot bricks tree sync instead of falling back to events",
    fix: "On snapshot root/merge failure, retry event-only sync before throwing (events still cover the window for ~7 days). A bad snapshot file should degrade to slower sync, not a dead wallet." },
  20: { severity: "Medium", title: "Concurrent buyTickets from one wallet do not both land",
    fix: "Serialize buys per client (mutex around buyTickets) or retry on sequence-number conflict; reconcile pending tickets after a failed chunk so paid deposits are never stranded as pending." },
  32: { severity: "Low", title: "Root-eviction path could not be exercised at the current deposit rate",
    fix: "No code change. Re-test after 64+ deposit txs, or add a unit test with a mocked known-root ring." },
  45: { severity: "Low", title: "Malformed proof points return 500 instead of 402 invalid_proof",
    fix: "Wrap snarkjs verify so a throw maps to 402 invalid_proof. A garbage proof is a client error, not a server error." },
  47: { severity: "Medium", title: "Empty question burns a ticket: proof is queued before the handler validates the body",
    fix: "Validate the request body before accepting/queueing the proof (middleware hook or merchant-side pre-check), or refund-by-not-queueing when the handler rejects. Until then the client also misleads: it keeps showing the burned ticket as unspent until the next spend attempt hits nullifier_reused." },
  48: { severity: "Low", title: "Oversized body (>1MB) returns 500 instead of 413",
    fix: "Catch the body-too-large error in the middleware and return 413 JSON. Also stops a 1MB+ unpaid body from reaching an HTML error page." },
  68: { severity: "Medium", title: "Deposit events no longer paginate to the full leaf set (RPC retention)",
    fix: "Expected once early deposits age out; the leaf snapshot is the mitigation — which makes snapshot freshness (finding on #88) load-bearing." },
  88: { severity: "High", title: "Published leaf snapshot is stale — daily snapshot Action has not landed",
    fix: "Check the snapshot-leaves workflow runs/permissions in GitHub Actions and refresh the snapshot. Fresh-wallet sync still works today (snapshot + newer events, scenario #89), but RPC retains ~7 days of events: if the snapshot stays frozen, cold sync breaks for new judges around 7 days after the snapshot ledger. This is the one to fix before Dec 29." },
  98: { severity: "Medium", title: "README pool-count claim is stale and undated",
    fix: "Date the claim or refresh it. Judges compare README numbers against the live pool." },
  99: { severity: "High", title: "verify:evidence fails from public sources",
    fix: "Read the failing check in the scenario evidence; if it is snapshot freshness it is the same root cause as #88. The verify script is linked from the README, so a judge running it today sees a failure." },
};
const SEV_ORDER = { High: 0, Medium: 1, Low: 2, Info: 3 };
const findings = failures
  .map((r) => ({
    r,
    ...(FINDING_META[r.n] ?? {
      severity: "Medium",
      title: r.name,
      fix: "Investigate from the evidence below; no fix was applied in this run.",
    }),
  }))
  .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.r.n - b.r.n);

const catRows = [...new Set(results.map((r) => r.category))].map((c) => {
  const rs = results.filter((r) => r.category === c);
  return `| ${c} | ${rs.filter((r) => r.pass).length}/${rs.length} |`;
});
const rows = results.map((r) => {
  const tx = r.txs.length
    ? r.txs.map((h) => `[\`${h.slice(0, 8)}…\`](${explorer(h)})`).join(" ")
    : "—";
  const wal = r.wallets?.length ? r.wallets.map((a) => `\`${short(a)}\``).join(", ") : "—";
  const cell = (s) => String(s).replace(/\|/g, "\\|");
  return `| ${r.n} | ${cell(r.name)} | ${wal} | ${cell(r.expected)} | ${cell(r.actual)} | ${r.pass ? "✅" : "❌"} | ${(r.durationMs / 1000).toFixed(1)}s | ${tx} |`;
});
const findingBlocks = findings.length
  ? findings.map((f) => `### [${f.severity}] #${f.r.n} — ${f.title}

- **Expected:** ${f.r.expected}
- **Actual:** ${f.r.actual}
- **Recommendation:** ${f.fix}`).join("\n\n")
  : "No failures. Every scenario behaved as expected.";

const feeLine = settleFees.length
  ? settleFees.map((f) => `batch ${f.count}: ${f.feeStroops}`).join(", ")
  : "none recorded";

const report = `# ShadowPass — 100-scenario feedback run

**Date:** 2026-12-21 · **Result: ${passed}/${results.length} scenarios passed,
${failures.length} finding(s)** · ${walletsGenerated.length} fresh testnet
wallets/merchants generated · runtime ${(runtimeMs / 60000).toFixed(1)} min ·
pool \`${POOL}\` (0.1 XLM/ticket, testnet) · live web ${PROD_WEB} ·
production merchant ${PROD_MERCHANT}

I ran this on 2026-12-21, after submitting ShadowPass to Stellar Hacks:
Full Orbit (DoraHacks build 55506, under review, deadline 2026-12-29), to
stress the submitted system harder than my 51-scenario run of 2026-12-17
([docs/test-report-50.md](test-report-50.md)) before judging ends. Every failure is reported as found, with evidence;
the first run (2026-12-21, 94/100) was feedback only, and the fixes it
led to are recorded at the end of this doc.

Reproduce: \`npm run scenarios:100\` (builds, then runs
\`scripts/scenarios-100.mjs\`; secrets land in gitignored
\`.local/scenarios100/\`, this doc and
\`docs/scenarios-100-results.json\` are rewritten). Payments and settlement
run against local merchants with generated keys so production stats are
only touched by the labelled production scenarios (#86–#100, of which only
#100 pays). Testnet only, no real funds. Pool went from
${poolAtStart.nextLeafIndex} leaves / ${poolAtStart.totalRedeemed} redeemed
at the start of the run to ${poolAtEnd ? `${poolAtEnd.nextLeafIndex} / ${poolAtEnd.totalRedeemed}` : "unknown"}
at the end — the growth is this run's own buys and settlements.

## Summary by category

| Category | Passed |
|---|---|
${catRows.join("\n")}

- Proving (Groth16, depth 20, Node): ${summary.proveMs ? `n=${summary.proveMs.n}, min ${summary.proveMs.min}ms, median ${summary.proveMs.median}ms, max ${summary.proveMs.max}ms` : "not measured"}.
- Off-chain verify (merchant-reported): ${summary.verifyMs ? `n=${summary.verifyMs.n}, min ${summary.verifyMs.min}ms, median ${summary.verifyMs.median}ms, max ${summary.verifyMs.max}ms` : "not measured"}.
- Settlement fees observed (stroops): ${feeLine}.
- Wallets/merchants generated: ${walletsGenerated.map((w) => `${w.label} \`${short(w.address)}\``).join(", ")}.

## Findings (failures, by severity)

${findingBlocks}

## Confirmed known limits (passed as documented, not new findings)

- **Two-merchant race (#69):** one ticket proved separately for two
  merchants is accepted by both before settlement; only the first to
  settle is paid, the second drops with \`NullifierAlreadySpent\` after
  already serving. Documented in the README; settlement speed is the
  mitigation.
- **Payload-only envelope (#43):** the server accepts a payment payload
  with no \`accepted\` terms (x402 v1 style). Terms are still enforced
  when present (#38–#41) and the proof binds merchant/request/root, so
  this is compatibility, not a bypass — but a stricter server would
  require \`accepted\`.
- **Public settle endpoint (#70):** \`POST /__shadowpass/settle\` is
  unauthenticated by demo design; it can only pay the merchant.
- **Failed buy leaves a pending ticket (#8):** an unfunded buy persists
  the ticket as \`pending\` before broadcast (crash-safety ordering) and it
  stays pending after rejection. It is unspendable and reconciles only if
  a deposit with that commitment ever lands; the store accumulates one
  dead pending ticket per failed buy.
- **Root ring (#32):** the 64-root history means a queued proof can
  become unredeemable after 64 further deposit transactions. At the
  current deposit rate the published snapshot root was still in the ring,
  so eviction itself was not exercised end-to-end in this run.

## What I did not test

- Freighter click-through in a real browser extension (implemented,
  still unverified — unchanged from submission).
- Browser proving path timing on a phone / low-end device (Node timings
  above; the web demo proves in-browser).
- Mainnet, real funds, USDC denomination, multiple denominations.
- Merchant behaviour under sustained load / many concurrent merchants
  (concurrency here is 2–3 parallel requests).
- Render cold-start timing from a judge's first click (merchant was warm;
  wake-on-page-load + keep-alive from Dec 26 cover this).
- A proper trusted-setup ceremony / audit (hackathon setup, disclosed).
- Mobile viewport rendering (no browser harness in this run; routes and
  assets were checked over HTTP only).

## Recommendations before the Dec 29 deadline

1. **Fix snapshot freshness first if #88/#99 failed** — check the daily
   snapshot Action, refresh the snapshot, re-run \`npm run verify:evidence\`
   until it is green from public sources. Everything else can wait until
   after judging; a stale snapshot is the only finding with a clock on it.
2. Empty-question ticket burn (#47) and corrupt-snapshot fallback (#19)
   are the next most user-visible; both are small, contained changes —
   but any production change during judging should be weighed against
   the risk of breaking the submitted flow, and re-verified with this
   harness plus \`npm run test:50\`.
3. The 500-instead-of-402/413 cases (#45, #48) are polish; batch them
   with the next server change.
4. Re-run this harness on Dec 28 housekeeping and compare counts.

## The 100 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}

Existing suites are separate from the 100: \`npm test\` (root
unit/integration), \`npm run test -w @shadowpass/web\`, pool cargo tests,
and the 51-scenario harness (\`npm run test:50\`).
`;
writeFileSync(join(ROOT, "docs/FEEDBACK-100-SCENARIOS.md"), report);
console.log(`\n${passed}/${results.length} passed, ${failures.length} finding(s). ` +
  `Report: docs/FEEDBACK-100-SCENARIOS.md`);
process.exit(failures.length === 0 ? 0 : 1);
