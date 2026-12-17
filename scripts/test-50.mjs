/**
 * ShadowPass scenario test run (2026-12-17 request; 51 scenarios since
 * 2026-12-17 evening — scenario #51 covers leaf-snapshot tree sync. The
 * file/script/report names keep "50" for link stability; counts inside are
 * the real current counts).
 *
 * Generates fresh Stellar testnet wallets, buys real tickets from the live
 * pool, pays a LOCAL demo merchant (own generated merchant key, so production
 * stats are not polluted except for the labelled production scenarios), and
 * writes docs/test-report-50.md + docs/test-50-results.json.
 *
 * Secrets (wallet/merchant keys, ticket stores) live only in gitignored
 * .local/test50/ (mode 600). The report contains public addresses and tx
 * hashes only. Testnet only, no real funds.
 *
 * Run: npm run test:50   (builds first)
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import * as snarkjs from "snarkjs";
import {
  MemoryTicketStore,
  PoolClient,
  ShadowPassClient,
  base64EncodeJson,
  be32,
  encodeProof,
  initPoseidon,
  merchantHash,
  parsePaymentRequired,
  poseidon2,
  requestHash,
} from "../packages/client/dist/index.js";
import { FileTicketStore, KeypairSigner, fileSnapshotLoader } from "../packages/client/dist/node.js";
import { StellarPoolChain } from "../packages/server/dist/index.js";
import { createMerchantApp } from "../apps/merchant-demo/dist/app.js";

const ROOT = process.cwd();
const DEPLOYMENTS = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"));
const POOL = process.env.POOL_CONTRACT_ID ?? DEPLOYMENTS.pool.contractId;
const DENOMINATION = BigInt(DEPLOYMENTS.pool.denomination);
const TICKET_XLM = (Number(DENOMINATION) / 1e7).toString();
const ASSET = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const PROD_WEB = "https://shadowpass.govmind.xyz";
const PROD_MERCHANT = "https://shadowpass-merchant.onrender.com";
const PROD_PAYTO = "GCUJWB2B5SO63STGZ4LSF62VBTHAYVFL3PLNG2MT3OUZJDKEXYJPCDTF";
const WASM = join(ROOT, "circuits/artifacts/ticket_spend.wasm");
const ZKEY = join(ROOT, "circuits/artifacts/ticket_spend.zkey");
const VK_PATH = join(ROOT, "circuits/artifacts/verification_key.json");
// Fresh directory per run: reusing ticket stores would resurrect tickets
// already spent on-chain in a previous run.
const LOCAL = join(ROOT, ".local/test50", new Date().toISOString().replace(/[:.]/g, "-"));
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
const settleFees = [];
const walletsGenerated = [];
const secretBook = {};

async function scenario(n, category, name, wallets, expected, fn) {
  const t0 = Date.now();
  try {
    const out = (await fn()) ?? {};
    results.push({
      n, category, name, wallets, expected,
      actual: out.actual ?? "as expected",
      pass: true, durationMs: Date.now() - t0,
      txs: out.txs ?? [],
    });
    console.log(`#${n} PASS ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({
      n, category, name, wallets, expected,
      actual: `FAILED: ${err instanceof Error ? err.message : String(err)}`,
      pass: false, durationMs: Date.now() - t0, txs: [],
    });
    console.log(`#${n} FAIL ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

async function friendbot(address) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    if (res.ok || res.status === 400) return;
    await sleep(1500 * (i + 1));
  }
  throw new Error(`friendbot failed for ${short(address)}`);
}

async function makeWallet(label, { fund = true, clientOpts = {} } = {}) {
  const keypair = Keypair.random();
  secretBook[label] = keypair.secret();
  walletsGenerated.push({ label, address: keypair.publicKey() });
  if (fund) {
    await friendbot(keypair.publicKey());
    await sleep(400);
  }
  const signer = new KeypairSigner(keypair);
  const client = new ShadowPassClient({
    poolId: POOL,
    store: new FileTicketStore(join(LOCAL, `${label}-tickets.json`), POOL),
    prover: { wasm: WASM, zkey: ZKEY },
    signer,
    ...clientOpts,
  });
  await client.init();
  return { label, keypair, signer, client, address: keypair.publicKey() };
}

async function startMerchant(label, { settleThreshold = 0 } = {}) {
  const keypair = Keypair.random();
  secretBook[label] = keypair.secret();
  walletsGenerated.push({ label, address: keypair.publicKey() });
  await friendbot(keypair.publicKey());
  await sleep(400);
  const { app, pay } = createMerchantApp({
    merchantKeypair: keypair,
    poolId: POOL,
    asset: ASSET,
    vkPath: VK_PATH,
    queueFile: join(LOCAL, `${label}-queue.json`),
    settleThreshold,
    settleIntervalMs: 0,
    webOrigin: PROD_WEB,
  });
  const warmMs = await pay.warmUp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { label, keypair, pay, server, url, payTo: keypair.publicKey(), warmMs };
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

async function manualHeader(wallet, merchant, q, { proveFor, rootOverride, acceptedOverride } = {}) {
  const { required, body } = await challenge(merchant.url, q);
  const option = required.accepts[0];
  const ticket = (await wallet.client.tickets()).find(
    (t) => t.status === "unspent" && t.leafIndex !== undefined,
  );
  assert(ticket, "no unspent ticket for manual proof");
  const proved = await wallet.client.prove(ticket, proveFor ?? merchant.payTo, {
    method: "POST",
    path: "/ask",
    body,
  });
  proveMs.push(proved.proveMs);
  const payload = { ...proved.payload };
  if (rootOverride) payload.root = rootOverride;
  const header = base64EncodeJson({
    x402Version: 2,
    resource: required.resource,
    accepted: acceptedOverride ?? option,
    payload,
  });
  return { header, body, ticket, proved };
}

async function postWithHeader(merchantUrl, body, header, headerName = "PAYMENT-SIGNATURE") {
  const res = await fetch(`${merchantUrl}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", [headerName]: header },
    body,
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* keep */ }
  return { res, json, text };
}

const statsOf = async (url) => (await fetch(`${url}/__shadowpass/stats`)).json();

// ---------------------------------------------------------------- setup
await initPoseidon();
const pool = new PoolClient({ poolId: POOL });
const M1 = await startMerchant("merchant-main");
const M2 = await startMerchant("merchant-auto", { settleThreshold: 3 });
const M3 = await startMerchant("merchant-empty");
const M4 = await startMerchant("merchant-warm");
const wrongMerchant = Keypair.random();
walletsGenerated.push({ label: "merchant-wrong (unfunded, proof binding only)", address: wrongMerchant.publicKey() });
pool.setSimulationSource(M1.payTo);
console.log(`local merchants: main=${short(M1.payTo)} auto=${short(M2.payTo)} warmUpMs=${M1.warmMs}`);

const W = {};
const state = {};

// ------------------------------------------------- A. wallet / tickets
await scenario(1, "Wallet & tickets", "Generated wallet A buys 1 ticket", [], "1 deposit tx, 1 unspent ticket", async () => {
  W.A = await makeWallet("wallet-a");
  const r = await W.A.client.buyTickets(1);
  assert((await W.A.client.unspentCount()) === 1, "unspent != 1");
  return { actual: `1 unspent, fee ${r.totalFeeStroops} stroops`, txs: r.depositTxs, wallets: [W.A.address] };
});
results[0].wallets = [W.A?.address].filter(Boolean);

await scenario(2, "Wallet & tickets", "Generated wallet B buys 10 tickets", [], "1 deposit tx, 10 unspent", async () => {
  W.B = await makeWallet("wallet-b");
  const r = await W.B.client.buyTickets(10);
  assert(r.depositTxs.length === 1 && (await W.B.client.unspentCount()) === 10, "buy 10 mismatch");
  return { actual: "10 unspent in 1 tx", txs: r.depositTxs };
});
results[1].wallets = [W.B?.address].filter(Boolean);

await scenario(3, "Wallet & tickets", "Generated wallet C buys 32 tickets (contract cap)", [], "1 deposit tx at cap", async () => {
  W.C = await makeWallet("wallet-c");
  const r = await W.C.client.buyTickets(32);
  assert(r.depositTxs.length === 1, `expected 1 tx, got ${r.depositTxs.length}`);
  return { actual: "32 tickets, 1 tx", txs: r.depositTxs };
});
results[2].wallets = [W.C?.address].filter(Boolean);

await scenario(4, "Wallet & tickets", "Generated wallet D buys 33 tickets (chunking)", [], "2 deposit txs (32+1)", async () => {
  W.D = await makeWallet("wallet-d");
  const r = await W.D.client.buyTickets(33);
  assert(r.depositTxs.length === 2, `expected 2 txs, got ${r.depositTxs.length}`);
  return { actual: "33 tickets in 2 txs", txs: r.depositTxs };
});
results[3].wallets = [W.D?.address].filter(Boolean);

await scenario(5, "Wallet & tickets", "Generated wallet E buys 100 tickets", [], "4 deposit txs (32+32+32+4)", async () => {
  W.E = await makeWallet("wallet-e");
  const r = await W.E.client.buyTickets(100);
  assert(r.depositTxs.length === 4, `expected 4 txs, got ${r.depositTxs.length}`);
  return { actual: `100 tickets in 4 txs, fees ${r.totalFeeStroops} stroops`, txs: r.depositTxs };
});
results[4].wallets = [W.E?.address].filter(Boolean);

await scenario(6, "Wallet & tickets", "Unfunded generated wallet cannot buy", [], "buyTickets rejects, no tickets activated", async () => {
  W.unfunded = await makeWallet("wallet-unfunded", { fund: false });
  let err = null;
  try { await W.unfunded.client.buyTickets(1); } catch (e) { err = e; }
  assert(err, "buy unexpectedly succeeded");
  assert((await W.unfunded.client.unspentCount()) === 0, "unfunded wallet has unspent tickets");
  return { actual: `rejected: ${String(err.message).slice(0, 120)}` };
});
results[5].wallets = [W.unfunded?.address].filter(Boolean);

await scenario(7, "Wallet & tickets", "Export backup from B, import into fresh client F", [W.B?.address].filter(Boolean), "all B tickets imported", async () => {
  W.F = await makeWallet("wallet-f");
  const backup = await W.B.client.exportBackup();
  const r = await W.F.client.importBackup(backup);
  assert(r.added === 10 && r.total === 10, `added=${r.added} total=${r.total}`);
  return { actual: `imported ${r.added} tickets into ${short(W.F.address)}'s store` };
});
results[6].wallets = [W.B?.address, W.F?.address].filter(Boolean);

await scenario(8, "Wallet & tickets", "Tampered backup is rejected", [W.B?.address].filter(Boolean), "integrity check throws", async () => {
  const backup = JSON.parse(await W.B.client.exportBackup());
  backup.tickets[0].commitment = "00".repeat(32);
  let err = null;
  try { await W.F.client.importBackup(JSON.stringify(backup)); } catch (e) { err = e; }
  assert(err && /integrity/.test(err.message), `unexpected: ${err?.message}`);
  return { actual: `rejected: ${err.message}` };
});

await scenario(9, "Wallet & tickets", "No-tickets wallet fetch fails with NoTicketsError", [], "typed error, nothing spent", async () => {
  W.G = await makeWallet("wallet-g");
  let err = null;
  try { await ask(W.G, M1.url, "What helps with anxiety at night?"); } catch (e) { err = e; }
  assert(err && err.code === "no_tickets", `unexpected: ${err?.message} code=${err?.code}`);
  return { actual: `NoTicketsError (${err.code})` };
});
results[8].wallets = [W.G?.address].filter(Boolean);

await scenario(10, "Wallet & tickets", "Cold tree sync root matches contract (wallet H)", [], "synced root == latest_root", async () => {
  W.H = await makeWallet("wallet-h");
  const tree = await W.H.client.syncTree();
  const stats = await pool.stats();
  const root = tree.root().toString(16).padStart(64, "0");
  assert(root === stats.latestRoot, "root mismatch");
  return { actual: `${stats.nextLeafIndex} leaves, root ${root.slice(0, 12)}… matches` };
});
results[9].wallets = [W.H?.address].filter(Boolean);

await scenario(11, "Wallet & tickets", "Sync after another wallet deposits (I buys 3, H resyncs)", [W.H?.address].filter(Boolean), "H sees +3 leaves, root matches", async () => {
  const before = (await pool.stats()).nextLeafIndex;
  W.I = await makeWallet("wallet-i");
  const r = await W.I.client.buyTickets(3);
  const tree = await W.H.client.syncTree();
  const stats = await pool.stats();
  assert(stats.nextLeafIndex === before + 3, "leaf count did not grow by 3");
  assert(tree.root().toString(16).padStart(64, "0") === stats.latestRoot, "root mismatch after resync");
  return { actual: `leaves ${before} -> ${stats.nextLeafIndex}, root matches`, txs: r.depositTxs };
});
results[10].wallets = [W.H?.address, W.I?.address].filter(Boolean);

await scenario(12, "Wallet & tickets", "Spent ticket cannot be spent again locally (A pays, then no tickets)", [W.A?.address].filter(Boolean), "first pay ok, second fetch NoTicketsError", async () => {
  const first = await ask(W.A, M1.url, "How can I sleep better without medication?");
  assert(first.response.status === 200 && first.receipt, `first pay status ${first.response.status}`);
  state.receiptA = first.receipt;
  let err = null;
  try { await ask(W.A, M1.url, "How can I sleep better without medication?"); } catch (e) { err = e; }
  assert(err && err.code === "no_tickets", `unexpected second: ${err?.message}`);
  return { actual: `paid once (proof ${first.receipt.proofHash.slice(0, 12)}…), then NoTicketsError` };
});

// ------------------------------------------------- B. payments (local merchant)
await scenario(13, "Payments", "Unpaid request returns x402 v2 402 challenge", [M1.payTo], "402 + PAYMENT-REQUIRED header + shadow-pass accept", async () => {
  const { res, required } = await challenge(M1.url, "Is a home HIV test reliable?");
  assert(res.status === 402, `status ${res.status}`);
  assert(res.headers.get("payment-required"), "missing PAYMENT-REQUIRED header");
  const opt = required.accepts[0];
  assert(opt.scheme === "shadow-pass" && opt.network === "stellar:testnet" && opt.payTo === M1.payTo && opt.extra.pool === POOL, "accept mismatch");
  return { actual: `402, scheme=${opt.scheme}, amount=${opt.amount}, resource=${required.resource.url}` };
});

await scenario(14, "Payments", "Wallet B pays for 1 question", [W.B.address], "200 + answer + disclaimer + receipt", async () => {
  const r = await ask(W.B, M1.url, "Can I take ibuprofen with my blood pressure medication?");
  assert(r.response.status === 200 && r.body.answer && /canned/.test(r.body.disclaimer), "bad paid response");
  state.receiptB1 = r.receipt;
  const s = await statsOf(M1.url);
  if (s.lastVerifyMs !== null) verifyMs.push(s.lastVerifyMs);
  return { actual: `200, proof ${r.receipt.proofHash.slice(0, 12)}…, prove ${r.receipt.proveMs}ms, verify ${s.lastVerifyMs}ms` };
});

await scenario(15, "Payments", "Wallet B pays for 3 questions in a row", [W.B.address], "3×200, distinct nullifiers", async () => {
  const nullifiers = new Set();
  for (const q of ["Is a home HIV test reliable?", "What helps with anxiety at night?", "When should I see a doctor about chest pain?"]) {
    const r = await ask(W.B, M1.url, q);
    assert(r.response.status === 200, `status ${r.response.status}`);
    nullifiers.add(r.receipt.nullifierHash);
  }
  assert(nullifiers.size === 3, "nullifiers not distinct");
  return { actual: "3 paid, 3 distinct nullifiers" };
});

await scenario(16, "Payments", "Wallet E pays for 5 questions", [W.E.address], "5×200", async () => {
  for (let i = 0; i < 5; i++) {
    const r = await ask(W.E, M1.url, `What should I do about a fever that will not break? (${i})`);
    assert(r.response.status === 200, `status ${r.response.status}`);
  }
  return { actual: "5 paid" };
});

await scenario(17, "Payments", "Replayed payment header is rejected", [W.B.address], "402 nullifier_reused, counter +1", async () => {
  const before = await statsOf(M1.url);
  const { res, json } = await postWithHeader(
    M1.url,
    JSON.stringify({ q: "Can I take ibuprofen with my blood pressure medication?" }),
    state.receiptB1.paymentHeader,
  );
  const after = await statsOf(M1.url);
  assert(res.status === 402 && json.error === "nullifier_reused", `status ${res.status} error ${json.error}`);
  assert(after.reusedBlocked === before.reusedBlocked + 1, "reusedBlocked did not increment");
  return { actual: `402 nullifier_reused, reusedBlocked ${before.reusedBlocked} -> ${after.reusedBlocked}` };
});

await scenario(18, "Payments", "Same proof with tampered body is rejected", [W.B.address], "402 request_hash_mismatch", async () => {
  const { res, json } = await postWithHeader(
    M1.url,
    JSON.stringify({ q: "A different question entirely?" }),
    state.receiptB1.paymentHeader,
  );
  assert(res.status === 402 && json.error === "request_hash_mismatch", `status ${res.status} error ${json.error}`);
  return { actual: "402 request_hash_mismatch" };
});

await scenario(19, "Payments", "Proof made for a different merchant is rejected", [W.E.address, wrongMerchant.publicKey()], "402 invalid_proof", async () => {
  const { header, body } = await manualHeader(W.E, M1, "What helps with anxiety at night?", { proveFor: wrongMerchant.publicKey() });
  const { res, json } = await postWithHeader(M1.url, body, header);
  assert(res.status === 402 && json.error === "invalid_proof", `status ${res.status} error ${json.error}`);
  return { actual: "402 invalid_proof (merchant binding)" };
});

await scenario(20, "Payments", "Unknown root is rejected", [W.E.address], "402 unknown_root", async () => {
  const { header, body } = await manualHeader(W.E, M1, "How can I sleep better without medication?", {
    rootOverride: "0x" + "11".repeat(32),
  });
  const { res, json } = await postWithHeader(M1.url, body, header);
  assert(res.status === 402 && json.error === "unknown_root", `status ${res.status} error ${json.error}`);
  return { actual: "402 unknown_root" };
});

await scenario(21, "Payments", "Malformed payment header is rejected", [M1.payTo], "402 malformed_payment", async () => {
  const { res, json } = await postWithHeader(M1.url, JSON.stringify({ q: "x" }), "not-base64-json!!");
  assert(res.status === 402 && json.error === "malformed_payment", `status ${res.status} error ${json.error}`);
  return { actual: "402 malformed_payment" };
});

await scenario(22, "Payments", "Legacy X-PAYMENT header is accepted", [W.B.address], "200 via legacy header", async () => {
  const r = await ask(W.B, M1.url, "What should I do about a fever that will not break?", { legacyHeader: true });
  assert(r.response.status === 200 && r.receipt.paymentHeaderName === "X-PAYMENT", `status ${r.response.status}`);
  return { actual: "200, header X-PAYMENT" };
});

await scenario(23, "Payments", "Concurrent spends from one wallet use distinct tickets", [W.E.address], "3 parallel pays, 3 distinct nullifiers", async () => {
  const rs = await Promise.all([
    ask(W.E, M1.url, "Concurrent question one?"),
    ask(W.E, M1.url, "Concurrent question two?"),
    ask(W.E, M1.url, "Concurrent question three?"),
  ]);
  assert(rs.every((r) => r.response.status === 200), `statuses ${rs.map((r) => r.response.status)}`);
  const nullifiers = new Set(rs.map((r) => r.receipt.nullifierHash));
  assert(nullifiers.size === 3, "concurrent spends reused a ticket");
  return { actual: "3 parallel 200s, distinct nullifiers" };
});

await scenario(24, "Payments", "Two wallets interleaved stay unlinkable to merchant", [W.B.address, W.E.address], "both pay, stats payer=unknown", async () => {
  const r1 = await ask(W.B, M1.url, "Interleaved question from B?");
  const r2 = await ask(W.E, M1.url, "Interleaved question from E?");
  assert(r1.response.status === 200 && r2.response.status === 200, "interleaved pay failed");
  const s = await statsOf(M1.url);
  assert(s.payer === "unknown", `payer=${s.payer}`);
  assert(r1.receipt.nullifierHash !== r2.receipt.nullifierHash, "nullifiers collide");
  return { actual: "both paid, payer=unknown, distinct nullifiers" };
});

await scenario(25, "Payments", "Merchant stats counters move exactly with traffic", [W.B.address], "requests +2, validProofs +1, waiting +1 per paid fetch", async () => {
  const before = await statsOf(M1.url);
  const r = await ask(W.B, M1.url, "Stats accuracy question?");
  assert(r.response.status === 200, "pay failed");
  const after = await statsOf(M1.url);
  assert(after.requests === before.requests + 2, `requests ${before.requests}->${after.requests}`);
  assert(after.validProofs === before.validProofs + 1, "validProofs delta wrong");
  assert(after.waiting === before.waiting + 1, "waiting delta wrong");
  return { actual: `requests ${before.requests}->${after.requests}, valid ${before.validProofs}->${after.validProofs}, waiting ${before.waiting}->${after.waiting}` };
});

await scenario(26, "Payments", "CORS preflight from production origin", [M1.payTo], "204 + allow-origin echo + payment headers allowed", async () => {
  const res = await fetch(`${M1.url}/ask`, {
    method: "OPTIONS",
    headers: {
      Origin: PROD_WEB,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,payment-signature",
    },
  });
  assert(res.status === 204, `status ${res.status}`);
  assert(res.headers.get("access-control-allow-origin") === PROD_WEB, "allow-origin mismatch");
  assert(/payment-signature/.test(res.headers.get("access-control-allow-headers") ?? ""), "payment-signature not allowed");
  return { actual: "204, origin echoed, payment-signature allowed" };
});

await scenario(27, "Payments", "Payment terms mismatch is rejected", [W.E.address], "402 payment_terms_mismatch", async () => {
  const { required } = await challenge(M1.url, "Terms mismatch?");
  const option = { ...required.accepts[0], amount: "999999" };
  const { header, body } = await manualHeader(W.E, M1, "Terms mismatch?", { acceptedOverride: option });
  const { res, json } = await postWithHeader(M1.url, body, header);
  assert(res.status === 402 && json.error === "payment_terms_mismatch", `status ${res.status} error ${json.error}`);
  return { actual: "402 payment_terms_mismatch" };
});

await scenario(28, "Payments", "Suggested questions carry the canned-answer disclaimer", [M1.payTo], "questions + disclaimer mentioning canned/not medical advice", async () => {
  const body = await (await fetch(`${M1.url}/suggested-questions`)).json();
  assert(Array.isArray(body.questions) && body.questions.length >= 4, "no questions");
  assert(/canned/.test(body.disclaimer) && /not medical advice/.test(body.disclaimer), "disclaimer weak");
  return { actual: `${body.questions.length} questions, disclaimer present` };
});

await scenario(29, "Payments", "Auto-settle fires at threshold 3 (merchant-auto)", [W.E.address, M2.payTo], "3 pays settle without manual trigger", async () => {
  for (let i = 0; i < 3; i++) {
    const r = await ask(W.E, M2.url, `Auto-settle question ${i}?`);
    assert(r.response.status === 200, `status ${r.response.status}`);
  }
  let s;
  for (let i = 0; i < 30; i++) {
    s = await statsOf(M2.url);
    if (s.waiting === 0 && s.batches >= 1) break;
    await sleep(2000);
  }
  assert(s.waiting === 0 && s.batches >= 1, `waiting=${s.waiting} batches=${s.batches}`);
  const batches = (await (await fetch(`${M2.url}/__shadowpass/batches`)).json()).batches;
  for (const b of batches) if (b.feeStroops) settleFees.push(Number(b.feeStroops));
  return { actual: `auto-settled, batches=${s.batches}, earned=${s.earnedSettled} XLM`, txs: batches.map((b) => b.txHash) };
});

await scenario(30, "Payments", "Settle with empty queue is a no-op", [M3.payTo], "settled=0, no tx", async () => {
  const r = await M3.pay.settleNow();
  assert(r.settled === 0 && r.batches.length === 0 && r.waiting === 0, JSON.stringify(r));
  return { actual: "settled 0, waiting 0" };
});

await scenario(31, "Payments", "Production merchant 402 resource URL is https", [PROD_PAYTO], "402 with https resource URL (trust proxy fix)", async () => {
  const { res, required } = await challenge(PROD_MERCHANT, "Production challenge check?");
  assert(res.status === 402, `status ${res.status}`);
  assert(required.resource.url.startsWith("https://"), `resource url ${required.resource.url}`);
  return { actual: `402, resource=${required.resource.url}` };
});

await scenario(32, "Payments", "Production merchant health reports production payTo + pool", [PROD_PAYTO], "ok=true, payTo and pool match", async () => {
  const h = await (await fetch(`${PROD_MERCHANT}/health`)).json();
  assert(h.ok && h.payTo === PROD_PAYTO && h.pool === POOL, JSON.stringify(h));
  return { actual: `ok, payTo ${short(h.payTo)}, pool ${short(h.pool)}` };
});

// ------------------------------------------------- C. settlement / chain
await scenario(33, "Settlement & chain", "Manual settle drains queue in batches of ≤3", [M1.payTo], "waiting 0, every batch count ≤3, merchant paid", async () => {
  const before = await statsOf(M1.url);
  assert(before.waiting >= 3, `only ${before.waiting} waiting`);
  const r = await M1.pay.settleNow();
  const after = await statsOf(M1.url);
  assert(after.waiting === 0 && r.settled === before.waiting, `settled ${r.settled}/${before.waiting}`);
  assert(r.batches.every((b) => b.count >= 1 && b.count <= 3), "batch cap violated");
  for (const b of r.batches) if (b.feeStroops) settleFees.push(Number(b.feeStroops));
  state.settledBatch = r.batches[0];
  return {
    actual: `settled ${r.settled} proofs in ${r.batches.length} batches (${r.batches.map((b) => b.count).join("+")}), earned ${after.earnedSettled} XLM`,
    txs: r.batches.map((b) => b.txHash),
  };
});

await scenario(34, "Settlement & chain", "Settle batch of exactly 1", [W.B.address, M1.payTo], "1 proof, 1 batch tx", async () => {
  const p = await ask(W.B, M1.url, "Batch of one question?");
  assert(p.response.status === 200, "pay failed");
  const r = await M1.pay.settleNow();
  assert(r.settled === 1 && r.batches.length === 1 && r.batches[0].count === 1, JSON.stringify(r.batches));
  if (r.batches[0].feeStroops) settleFees.push(Number(r.batches[0].feeStroops));
  return { actual: `batch of 1, fee ${r.batches[0].feeStroops} stroops`, txs: [r.batches[0].txHash] };
});

await scenario(35, "Settlement & chain", "Settle batch of exactly 2", [W.E.address, M1.payTo], "2 proofs, 1 batch tx", async () => {
  for (const q of ["Batch of two, first?", "Batch of two, second?"]) {
    const p = await ask(W.E, M1.url, q);
    assert(p.response.status === 200, "pay failed");
  }
  const r = await M1.pay.settleNow();
  assert(r.settled === 2 && r.batches.length === 1 && r.batches[0].count === 2, JSON.stringify(r.batches));
  if (r.batches[0].feeStroops) settleFees.push(Number(r.batches[0].feeStroops));
  return { actual: `batch of 2, fee ${r.batches[0].feeStroops} stroops`, txs: [r.batches[0].txHash] };
});

await scenario(36, "Settlement & chain", "Double-settle same proof on-chain is rejected", [W.E.address, M1.payTo], "second redeem simulation fails NullifierAlreadySpent", async () => {
  const ticket = (await W.E.client.tickets()).find((t) => t.status === "unspent" && t.leafIndex !== undefined);
  const proved = await W.E.client.prove(ticket, M1.payTo, {
    method: "POST", path: "/ask", body: JSON.stringify({ q: "Direct redeem?" }),
  });
  proveMs.push(proved.proveMs);
  const item = {
    proof: encodeProof(proved.payload.proof),
    root: proved.root,
    nullifierHash: proved.nullifierHash,
    requestHash: proved.requestHash,
  };
  const tx = await pool.redeemBatch(M1.keypair ? new KeypairSigner(M1.keypair) : null, M1.payTo, [item]);
  if (tx.feeCharged) settleFees.push(Number(tx.feeCharged));
  const chain = new StellarPoolChain({ poolId: POOL, payTo: M1.payTo, settler: new KeypairSigner(M1.keypair) });
  const simError = await chain.simulateRedeem([item]);
  assert(simError && /NullifierAlreadySpent|#12/.test(simError), `simError=${simError}`);
  state.directRedeem = { item, ticket };
  return { actual: `first redeem paid, second rejected: ${simError}`, txs: [tx.hash] };
});

await scenario(37, "Settlement & chain", "Batch with one bad proof fails atomically", [W.E.address, M1.payTo], "simulation fails, good nullifier stays unspent", async () => {
  const ticket = (await W.E.client.tickets()).find(
    (t) => t.status === "unspent" && t.leafIndex !== undefined && t.id !== state.directRedeem.ticket.id,
  );
  const proved = await W.E.client.prove(ticket, M1.payTo, {
    method: "POST", path: "/ask", body: JSON.stringify({ q: "Atomic batch?" }),
  });
  proveMs.push(proved.proveMs);
  const good = {
    proof: encodeProof(proved.payload.proof),
    root: proved.root,
    nullifierHash: proved.nullifierHash,
    requestHash: proved.requestHash,
  };
  const bad = { ...good, nullifierHash: "22".repeat(32) };
  const chain = new StellarPoolChain({ poolId: POOL, payTo: M1.payTo, settler: new KeypairSigner(M1.keypair) });
  const simError = await chain.simulateRedeem([good, bad]);
  assert(simError, "bad batch simulated as ok");
  assert((await pool.isSpent(good.nullifierHash)) === false, "good nullifier was marked spent");
  return { actual: `atomic failure (${simError}), good ticket still unspent on-chain` };
});

await scenario(38, "Settlement & chain", "is_spent true for settled, false for unspent", [W.E.address], "on-chain nullifier set answers both ways", async () => {
  const spent = await pool.isSpent(state.directRedeem.item.nullifierHash);
  // Last unspent ticket: earlier ones may have been proved manually
  // (settled on-chain without a local status change, e.g. scenario 36).
  const fresh = (await W.E.client.tickets()).filter((t) => t.status === "unspent").pop();
  const unspent = await pool.isSpent(fresh.nullifierHash);
  assert(spent === true && unspent === false, `spent=${spent} unspent=${unspent}`);
  return { actual: "settled=true, unspent=false" };
});

await scenario(39, "Settlement & chain", "is_known_root true for latest, false for random", [], "recent-roots ring answers both ways", async () => {
  const latest = await pool.latestRoot();
  assert((await pool.isKnownRoot(latest)) === true, "latest root unknown");
  assert((await pool.isKnownRoot("33".repeat(32))) === false, "random root known");
  return { actual: `latest ${latest.slice(0, 12)}… known, random unknown` };
});

await scenario(40, "Settlement & chain", "Stats, latest_root and deposit events agree", [], "leaves == nextLeafIndex, tree root == latest_root", async () => {
  const stats = await pool.stats();
  const { leaves } = await pool.fetchDepositLeaves({ knownLeafCount: 0 });
  assert(leaves.size === stats.nextLeafIndex, `events ${leaves.size} vs nextLeafIndex ${stats.nextLeafIndex}`);
  const tree = await W.H.client.syncTree();
  assert(tree.root().toString(16).padStart(64, "0") === stats.latestRoot, "root mismatch");
  return { actual: `${stats.totalDeposits} deposits, ${stats.totalRedeemed} redeemed, ${leaves.size} event leaves, roots agree` };
});

// ------------------------------------------------- D. crypto / vectors
await scenario(41, "Crypto & vectors", "Poseidon JS outputs match shared test vectors", [], "all vectors exact (Rust/circuit side covered by cargo tests)", async () => {
  const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/poseidon.json"), "utf8"));
  for (const vec of v.vectors) {
    const out = poseidon2(BigInt(vec.inputs[0]), BigInt(vec.inputs[1]));
    assert(out.toString() === vec.output, `poseidon(${vec.inputs}) mismatch`);
  }
  return { actual: `${v.vectors.length}/${v.vectors.length} Poseidon vectors exact` };
});

await scenario(42, "Crypto & vectors", "merchantHash matches shared vectors", [], "all vectors exact", async () => {
  const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/encoding.json"), "utf8"));
  for (const vec of v.merchantHash)
    assert(merchantHash(vec.address).toString() === vec.merchantHash, `merchantHash ${vec.address} mismatch`);
  return { actual: `${v.merchantHash.length}/${v.merchantHash.length} merchantHash vectors exact` };
});

await scenario(43, "Crypto & vectors", "requestHash matches shared vectors", [], "all vectors exact", async () => {
  const v = JSON.parse(readFileSync(join(ROOT, "test-vectors/encoding.json"), "utf8"));
  for (const vec of v.requestHash) {
    const out = requestHash(vec.method, vec.path, new TextEncoder().encode(vec.body));
    assert(out.toString() === vec.requestHash, `requestHash ${vec.method} ${vec.path} mismatch`);
    assert(be32(out) === vec.requestHashHex.replace(/^0x/, ""), "hex form mismatch");
  }
  return { actual: `${v.requestHash.length}/${v.requestHash.length} requestHash vectors exact` };
});

await scenario(44, "Crypto & vectors", "Verifier warm-up: cold vs warm verify timing", [W.C.address, M4.payTo], "first paid verify after warmUp well under cold 4,994ms", async () => {
  // Cold measurement in a fresh child process (snarkjs/ffjavascript cold).
  const childScript = join(LOCAL, "cold-verify.mjs");
  writeFileSync(childScript, `
    import * as snarkjs from "snarkjs"; import fs from "node:fs";
    const vk = JSON.parse(fs.readFileSync("circuits/artifacts/verification_key.json", "utf8"));
    const dummy = { pi_a: vk.vk_alpha_1, pi_b: vk.vk_beta_2, pi_c: vk.vk_delta_2, protocol: "groth16", curve: "bn128" };
    const sig = Array.from({ length: vk.IC.length - 1 }, () => "0");
    let t = Date.now(); await snarkjs.groth16.verify(vk, sig, dummy); const cold = Date.now() - t;
    t = Date.now(); await snarkjs.groth16.verify(vk, sig, dummy); const warm = Date.now() - t;
    console.log(JSON.stringify({ cold, warm })); process.exit(0);
  `);
  const child = execFileSync("node", [childScript], { cwd: ROOT, encoding: "utf8" });
  const { cold, warm } = JSON.parse(child.trim().split("\n").pop());
  // Wallet C's tickets are untouched (E has manually-proved tickets whose
  // local status is still unspent after on-chain settlement in #36).
  const p = await ask(W.C, M4.url, "Warm verifier question?");
  assert(p.response.status === 200, "warm merchant pay failed");
  const s = await statsOf(M4.url);
  verifyMs.push(s.lastVerifyMs);
  assert(s.lastVerifyMs < 1000, `first verify after warmUp took ${s.lastVerifyMs}ms`);
  return { actual: `fresh-process dummy verify cold=${cold}ms warm=${warm}ms; merchant boot warmUp=${M4.warmMs}ms; first real verify=${s.lastVerifyMs}ms (production cold was 4,994ms before warm-up)` };
});

await scenario(45, "Crypto & vectors", "Tampered proof fails off-chain verification", [W.E.address], "snarkjs verify returns false", async () => {
  const ticket = (await W.E.client.tickets()).find((t) => t.status === "unspent" && t.leafIndex !== undefined);
  const proved = await W.E.client.prove(ticket, M1.payTo, {
    method: "POST", path: "/ask", body: JSON.stringify({ q: "Tamper check?" }),
  });
  proveMs.push(proved.proveMs);
  const vk = JSON.parse(readFileSync(VK_PATH, "utf8"));
  const signals = [
    BigInt("0x" + proved.root).toString(),
    BigInt("0x" + proved.nullifierHash).toString(),
    BigInt("0x" + proved.merchantHash).toString(),
    BigInt("0x" + proved.requestHash).toString(),
  ];
  const good = await snarkjs.groth16.verify(vk, signals, proved.payload.proof);
  const tampered = structuredClone(proved.payload.proof);
  tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
  const bad = await snarkjs.groth16.verify(vk, signals, tampered).catch(() => false);
  assert(good === true && bad === false, `good=${good} tampered=${bad}`);
  return { actual: "valid proof verifies, tampered proof rejected" };
});

// ------------------------------------------------- E. production smoke
await scenario(46, "Production smoke", "All 5 web routes return 200", [], "/, /app, /app/demo, /app/merchant, /app/chain = 200", async () => {
  const codes = [];
  for (const p of ["/", "/app", "/app/demo", "/app/merchant", "/app/chain"]) {
    const res = await fetch(PROD_WEB + p);
    codes.push(`${p}=${res.status}`);
    assert(res.status === 200, `${p} -> ${res.status}`);
  }
  return { actual: codes.join(" ") };
});

await scenario(47, "Production smoke", "Prover circuit assets serve from production web", [], "wasm + zkey 200, >1MB each", async () => {
  const out = [];
  for (const p of ["/circuits/ticket_spend.wasm", "/circuits/ticket_spend.zkey"]) {
    const res = await fetch(PROD_WEB + p);
    const buf = await res.arrayBuffer();
    assert(res.status === 200 && buf.byteLength > 1_000_000, `${p} ${res.status} ${buf.byteLength}`);
    out.push(`${p.split("/").pop()} ${(buf.byteLength / 1e6).toFixed(1)}MB`);
  }
  return { actual: out.join(", ") };
});

await scenario(48, "Production smoke", "Production merchant stats shape + payer unknown", [PROD_PAYTO], "stats fields present, payer=unknown", async () => {
  const s = await statsOf(PROD_MERCHANT);
  assert(s.payTo === PROD_PAYTO && s.payer === "unknown" && typeof s.waiting === "number", JSON.stringify(s).slice(0, 200));
  state.prodStatsBefore = s;
  return { actual: `requests=${s.requests} valid=${s.validProofs} waiting=${s.waiting} batches=${s.batches} payer=unknown` };
});

await scenario(49, "Production smoke", "OG image, favicon and manifest serve", [], "og.png, icon, manifest = 200", async () => {
  const out = [];
  for (const p of ["/og.png", "/icon.png", "/manifest.webmanifest"]) {
    const res = await fetch(PROD_WEB + p);
    out.push(`${p}=${res.status}`);
    assert(res.status === 200, `${p} -> ${res.status}`);
  }
  return { actual: out.join(" ") };
});

await scenario(50, "Production smoke", "Production paid flow: generated wallet buys 3, pays 3, auto-settles", [], "3 paid on production merchant, batch settles", async () => {
  W.J = await makeWallet("wallet-j-prod");
  const buy = await W.J.client.buyTickets(3);
  const before = await statsOf(PROD_MERCHANT);
  for (let i = 0; i < 3; i++) {
    const r = await ask(W.J, PROD_MERCHANT, `Production smoke question ${i}?`);
    assert(r.response.status === 200, `prod pay ${i} status ${r.response.status}`);
  }
  let s;
  for (let i = 0; i < 45; i++) {
    s = await statsOf(PROD_MERCHANT);
    if (s.batches > before.batches && s.waiting <= before.waiting) break;
    await sleep(2000);
  }
  assert(s.batches > before.batches, `no new batch (before=${before.batches} after=${s.batches} waiting=${s.waiting})`);
  if (s.lastVerifyMs !== null) verifyMs.push(s.lastVerifyMs);
  const batches = (await (await fetch(`${PROD_MERCHANT}/__shadowpass/batches`)).json()).batches;
  const latest = batches[batches.length - 1];
  return {
    actual: `bought 3, paid 3 on production, batches ${before.batches} -> ${s.batches}, lastVerifyMs=${s.lastVerifyMs}`,
    txs: [...buy.depositTxs, latest.txHash],
  };
});
results[49].wallets = [W.J?.address, PROD_PAYTO].filter(Boolean);

// --------------------------------------- F. leaf snapshot / aged-out RPC
await scenario(51, "Tree sync (snapshot)", "Aged-out RPC window: fresh wallet syncs from leaf snapshot only, buys, pays production merchant", [], "snapshot leaves + events from snapshot ledger only; buy 3, production ask 200", async () => {
  const snapPath = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);
  assert(existsSync(snapPath), "leaf snapshot missing — run npm run snapshot:leaves");
  const snap = JSON.parse(readFileSync(snapPath, "utf8"));
  assert(
    snap.poolId === POOL && snap.leafCount === snap.leaves.length && snap.leafCount >= 240,
    `snapshot shape wrong: pool=${snap.poolId} leafCount=${snap.leafCount}`,
  );
  // eventFloorLedger = snapshot ledger: the client refuses to fetch any
  // deposit event older than the snapshot, simulating those events having
  // aged out of RPC retention. Leaves before the snapshot can only come
  // from the snapshot file; the root is still verified against the chain.
  W.K = await makeWallet("wallet-k-snapshot", {
    clientOpts: {
      snapshotLoader: fileSnapshotLoader(snapPath, POOL),
      eventFloorLedger: snap.ledger,
    },
  });
  const buy = await W.K.client.buyTickets(3);
  const tree = await W.K.client.syncTree();
  const stats = await pool.stats();
  const root = tree.root().toString(16).padStart(64, "0");
  assert(
    root === stats.latestRoot || (await pool.isKnownRoot(root)),
    "snapshot-synced root is not the contract latest/known root",
  );
  const r = await ask(W.K, PROD_MERCHANT, "Snapshot sync check: what helps with anxiety at night?");
  assert(r.response.status === 200 && r.receipt, `production ask status ${r.response.status}`);
  return {
    actual:
      `snapshot ${snap.leafCount} leaves to ledger ${snap.ledger} (generated ${snap.generatedAt}); ` +
      `events before that ledger ignored; bought 3, root verified, production ask 200, ` +
      `proof ${r.receipt.proofHash.slice(0, 12)}…, prove ${r.receipt.proveMs}ms`,
    txs: buy.depositTxs,
  };
});
results[50].wallets = [W.K?.address, PROD_PAYTO].filter(Boolean);

// ---------------------------------------------------------------- report
for (const m of [M1, M2, M3, M4]) {
  m.pay.close();
  m.server.close();
}
writeFileSync(join(LOCAL, "secrets.json"), JSON.stringify(secretBook, null, 2), { mode: 0o600 });
chmodSync(join(LOCAL, "secrets.json"), 0o600);

const passed = results.filter((r) => r.pass).length;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const summary = {
  ranAt: new Date().toISOString(),
  total: results.length,
  passed,
  failed: results.length - passed,
  walletsGenerated: walletsGenerated.length,
  proveMs: { n: proveMs.length, min: Math.min(...proveMs), median: median(proveMs), max: Math.max(...proveMs) },
  verifyMs: { n: verifyMs.length, min: Math.min(...verifyMs), median: median(verifyMs), max: Math.max(...verifyMs) },
  settleFeeStroops: settleFees,
  wallets: walletsGenerated,
  results,
};
writeFileSync(join(ROOT, "docs/test-50-results.json"), JSON.stringify(summary, null, 2) + "\n");

const catRows = [...new Set(results.map((r) => r.category))].map((c) => {
  const rs = results.filter((r) => r.category === c);
  return `| ${c} | ${rs.filter((r) => r.pass).length}/${rs.length} |`;
});
const rows = results.map((r) => {
  const tx = r.txs.length
    ? r.txs.map((h) => `[\`${h.slice(0, 8)}…\`](${explorer(h)})`).join(" ")
    : "—";
  const wal = r.wallets?.length ? r.wallets.map((a) => `\`${short(a)}\``).join(", ") : "—";
  return `| ${r.n} | ${r.name} | ${wal} | ${r.expected} | ${r.actual} | ${r.pass ? "✅" : "❌"} | ${(r.durationMs / 1000).toFixed(1)}s | ${tx} |`;
});

const report = `# ShadowPass — mock-data audit + 51-scenario test report

**Date:** ${summary.ranAt.slice(0, 10)} · **Result: ${passed}/${results.length} scenarios passed** ·
${walletsGenerated.length} fresh testnet wallets/merchants generated for this run ·
pool \`${POOL}\` (${TICKET_XLM} XLM/ticket) · live web ${PROD_WEB} · production
merchant ${PROD_MERCHANT}

Reproduce: \`npm run test:50\` (builds, then runs \`scripts/test-50.mjs\`;
secrets land in gitignored \`.local/test50/\`, report + machine-readable
\`docs/test-50-results.json\` are rewritten). Payments run against a local
demo merchant with its own generated key so production stats are only touched
by the labelled production scenarios (#31, #32, #48, #50, #51). Testnet only.

> Scenario #51 (added 2026-12-17) covers leaf-snapshot tree sync: a fresh
> wallet forced to ignore deposit events older than the published snapshot
> (simulating RPC retention aging) buys tickets and pays the production
> merchant. File/script names keep "50" for link stability; the counts in
> this report are the real current counts.

## Mock-data audit (2026-12-17)

I audited the whole repo for hard-coded balances/counts, fallback values
shown when APIs fail, fixture data presented as live, placeholder
addresses/tx hashes, and stale numbers presented as current. Found and fixed:

| Item | Action |
|---|---|
| Chain screen substituted recorded SDK settlement batches (hard-coded count/amount) when the merchant had none | Removed the fallback; honest empty state until this merchant settles |
| Landing + chain recorded txs (real, but static) read as current state | Labelled "recorded … 2026-12-16" / dated normal-trail note |
| Demo suggested questions duplicated as a local fallback list | Removed; questions come only from the merchant, none shown when offline |
| Default merchant address in web config/.env.example was the old local merchant | Updated to the production merchant \`GCUJWB…DTF\` |
| \`api.example\` placeholder URLs in landing snippet + client docs | Replaced with the real production merchant URL |
| Seeded local spend record screenshot in docs | Deleted; note left in deploy report |
| README stale numbers (21 tests, undated pool stats, "1¢ tickets") | Corrected/dated |
| Screenshots show 2026-12-16 numbers | Captioned as dated captures in web report |
| Merchant 402 \`resource.url\` was \`http://\` behind Render's proxy | trust proxy + x-forwarded-proto handling; scenario #31 verifies https |
| First production proof check took 4,994ms cold | Verifier warm-up on boot + verify parallel with RPC checks; scenario #44 measures cold vs warm |
| Mobile Merchant table/code overflow; false "no tickets" flash | Responsive CSS; tickets-loaded state before empty state |
| Concurrent \`fetch()\` calls could pick the same ticket | In-process ticket reservation in the client SDK; scenario #23 |

Verified clean (no mock data): wallet/merchant/demo screens (all numbers from
contract stats, merchant stats, or the browser ticket store; empty/offline
states are explicit), pool count (live contract read, "…" while loading),
seed tickets (real deposits, secrets discarded, disclosed), canned health
answers + suggested questions (disclosed demo content with disclaimer on
every response — kept, labelled), test fixtures (test-only, never in
production paths).

## Summary by category

| Category | Passed |
|---|---|
${catRows.join("\n")}

- Proving (Groth16, depth 20, Node): n=${summary.proveMs.n}, min ${summary.proveMs.min}ms,
  median ${summary.proveMs.median}ms, max ${summary.proveMs.max}ms.
- Off-chain verify (merchant-reported): n=${summary.verifyMs.n}, min ${summary.verifyMs.min}ms,
  median ${summary.verifyMs.median}ms, max ${summary.verifyMs.max}ms.
- Settlement fees observed (stroops): ${settleFees.join(", ") || "none recorded"}.
- Wallets/merchants generated: ${walletsGenerated.map((w) => `${w.label} \`${short(w.address)}\``).join(", ")}.

## Screenshots

Captured 2026-12-17 from the evening 50-scenario rerun (started 17:35
Lagos, 50/50 at the time). The harness has since grown to 51 scenarios
(#51, leaf-snapshot sync, added later on 2026-12-17), so these captures
still show 50 — they are dated history, not the current run. The table
below is this run's data.

![Terminal output of the 2026-12-17 test:50 rerun showing all 50 scenarios PASS](screenshots/test-50-terminal.png)

*Real terminal output of \`npm run test:50\` on 2026-12-17, rendered from
the captured log file.*

![README test-report section with category table and measured timings](screenshots/test-50-readme.png)

*The README "Test report" section as of 2026-12-17, rendered locally from
README.md for capture.*

![Test report summary and scenarios 1-20 table with pass marks and tx links](screenshots/test-50-report-table.png)

*Excerpt of the 2026-12-17 report (summary + scenarios 1–20), rendered
locally for capture; the full table for this run is below.*

## The 51 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}

Existing suites are run separately and are not part of the 51:
\`npm test\` (root unit/integration), \`npm run test -w @shadowpass/web\`,
and the pool contract's cargo tests.
`;
writeFileSync(join(ROOT, "docs/test-report-50.md"), report);
console.log(`\n${passed}/${results.length} passed. Report: docs/test-report-50.md`);
process.exit(passed === results.length ? 0 : 1);
