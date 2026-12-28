/**
 * ShadowPass adversarial attack test (Francis, 2026-12-28): try to break
 * what ShadowPass is meant to prevent — link a payer to a request, spend
 * without paying, double-spend one ticket, drain/steal from the pool
 * (including front-running a copied proof), and abuse the merchant/client
 * surface. Follows the 100 scenarios (100/100, 2026-12-21) and the stress
 * test (48/48, 2026-12-23); this run is attack-shaped, not load-shaped.
 *
 * Attacks run against LOCAL merchants with generated testnet wallets only.
 * Production gets one light smoke (site + merchant /health, no paid flow).
 * Secrets live only in gitignored .local/attack-shadowpass/ (mode 600).
 * Testnet only, no real funds.
 *
 * Each attack's verdict is one of:
 *   held             — the defence stopped the attack
 *   documented-limit — the attack reproduced a limit already disclosed in
 *                      the README (settlement race, queue wipe, backup as
 *                      cash, network metadata, root-ring eviction cost)
 *   BROKE            — a new break: free serve, theft, drain, or linkage
 * The script exits 1 only if a BROKE verdict occurs, after writing
 * docs/attack-shadowpass-results.json and docs/FEEDBACK-ATTACK-TEST.md.
 *
 * Run: npm run attack:shadowpass   (builds first)
 */
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import express from "express";
import { Keypair, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import {
  MemoryTicketStore, MerkleTree, PoolClient, ShadowPassClient, base64EncodeJson,
  be32, encodeProof, generateTicket, initPoseidon, parseLeafSnapshot,
  parsePaymentRequired, requestHash,
} from "../packages/client/dist/index.js";
import { FileTicketStore, KeypairSigner, fileSnapshotLoader } from "../packages/client/dist/node.js";
import { shadowPass } from "../packages/server/dist/index.js";
import { createMerchantApp } from "../apps/merchant-demo/dist/app.js";

const execFileP = promisify(execFile);
const ROOT = process.cwd();
const DEP = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"));
const POOL = DEP.pool.contractId, ASSET = DEP.pool.token;
const OLD_POOL = DEP.previousPools[0].pool.contractId;
const PROD_WEB = "https://shadowpass.govmind.xyz";
const PROD_MERCHANT = "https://shadowpass-merchant.onrender.com";
const WASM = join(ROOT, "circuits/artifacts/ticket_spend.wasm");
const ZKEY = join(ROOT, "circuits/artifacts/ticket_spend.zkey");
const VK = join(ROOT, "circuits/artifacts/verification_key.json");
const SNAP_PATH = join(ROOT, "apps/web/public/leaves", `${POOL}.json`);
const LOCAL = join(ROOT, ".local/attack-shadowpass", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(LOCAL, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const assert = (c, m) => { if (!c) throw new Error(m); };
const xlm = (stroops) => (Number(stroops) / 1e7).toFixed(7).replace(/0+$/, "").replace(/\.$/, ".0");
const strip0x = (h) => h.replace(/^0x/, "").toLowerCase();

const results = [], proveMs = [], secretBook = {}, walletsGenerated = [];
const metrics = {};
const runStarted = Date.now();

async function attack(n, group, name, expected, fn) {
  const t0 = Date.now();
  try {
    const out = (await fn()) ?? {};
    const verdict = out.verdict ?? "held";
    results.push({
      n, group, attack: name, expected, actual: out.actual ?? "as expected",
      verdict, severity: out.severity ?? (verdict === "BROKE" ? "high" : "none"),
      cost: out.cost ?? "0 XLM", txs: out.txs ?? [], durationMs: Date.now() - t0,
    });
    console.log(`#${n} ${verdict.toUpperCase()} ${name} (${Date.now() - t0}ms) — ${out.actual ?? ""}`);
  } catch (err) {
    results.push({
      n, group, attack: name, expected,
      actual: `BROKE/harness failure: ${err instanceof Error ? err.message : String(err)}`,
      verdict: "BROKE", severity: "high", cost: "unknown", txs: [], durationMs: Date.now() - t0,
    });
    console.log(`#${n} BROKE ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

async function friendbot(address) {
  for (let i = 0; i < 8; i++) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    if (res.ok || res.status === 400) return;
    await sleep(1500 * (i + 1));
  }
  throw new Error(`friendbot failed for ${short(address)}`);
}

async function makeWallet(label, { fund = true, clientOpts = {}, store, keypair } = {}) {
  const kp = keypair ?? Keypair.random();
  if (!keypair) {
    secretBook[label] = kp.secret();
    walletsGenerated.push({ label, address: kp.publicKey() });
  }
  if (fund) { await friendbot(kp.publicKey()); await sleep(300); }
  const signer = new KeypairSigner(kp);
  const client = new ShadowPassClient({
    poolId: POOL,
    store: store ?? new FileTicketStore(join(LOCAL, `${label}-tickets.json`), POOL),
    prover: { wasm: WASM, zkey: ZKEY }, signer,
    snapshotLoader: fileSnapshotLoader(SNAP_PATH, POOL),
    ...clientOpts,
  });
  await client.init();
  return { label, keypair: kp, signer, client, address: kp.publicKey() };
}

async function listen(app) {
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
const merchants = [];
async function startDemoMerchant(label, { keypair, queueFile } = {}) {
  const kp = keypair ?? Keypair.random();
  if (!keypair) {
    secretBook[label] = kp.secret();
    walletsGenerated.push({ label, address: kp.publicKey() });
    await friendbot(kp.publicKey()); await sleep(300);
  }
  const qf = queueFile ?? join(LOCAL, `${label}-queue.json`);
  const { app, pay } = createMerchantApp({
    merchantKeypair: kp, poolId: POOL, asset: ASSET, vkPath: VK, queueFile: qf,
    settleThreshold: 0, settleIntervalMs: 0, webOrigin: PROD_WEB,
  });
  await pay.warmUp();
  const { server, url } = await listen(app);
  const m = { label, keypair: kp, signer: new KeypairSigner(kp), pay, server, url, payTo: kp.publicKey(), queueFile: qf, logs: [] };
  merchants.push(m); return m;
}
async function startDirectMerchant(label, { keypair, queueFile, rpcUrl, capture } = {}) {
  const kp = keypair ?? Keypair.random();
  if (!keypair) {
    secretBook[label] = kp.secret();
    walletsGenerated.push({ label, address: kp.publicKey() });
    await friendbot(kp.publicKey()); await sleep(300);
  }
  const qf = queueFile ?? join(LOCAL, `${label}-queue.json`);
  const logs = [];
  const pay = shadowPass({
    price: "0.1", payTo: kp.publicKey(), pool: POOL, asset: ASSET, network: "stellar:testnet",
    vk: VK, settler: new KeypairSigner(kp), queueFile: qf, corsOrigin: PROD_WEB,
    ...(rpcUrl ? { rpcUrl } : {}),
    validateRequest: (req) => {
      const q = req.body?.q;
      return typeof q === "string" && q.trim() !== "" ? null : { status: 400, error: "expected JSON body { q: string }" };
    },
    logger: (m) => logs.push(m),
  });
  await pay.warmUp();
  const app = express();
  if (capture) app.use((req, _res, next) => {
    capture.push({
      method: req.method, path: req.originalUrl, ip: req.ip,
      ua: req.get("user-agent") ?? null, origin: req.get("origin") ?? null,
      forwardedFor: req.get("x-forwarded-for") ?? null,
      headerNames: Object.keys(req.headers),
    });
    next();
  });
  app.use(pay.router);
  app.post("/ask", pay, (req, res) => res.json({ answer: "direct answer", disclaimer: "canned demo answer, not medical advice" }));
  const { server, url } = await listen(app);
  const m = { label, keypair: kp, signer: new KeypairSigner(kp), pay, server, url, payTo: kp.publicKey(), queueFile: qf, logs };
  merchants.push(m); return m;
}
function stopMerchant(m) { try { m.pay.close(); } catch {} try { m.server.close(); } catch {} }

const challengeCache = new Map();
async function challenge(url, path = "/ask") {
  const key = url + path;
  if (!challengeCache.has(key)) {
    const res = await fetch(`${url}${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: "challenge probe?" }),
    });
    const text = await res.text();
    challengeCache.set(key, parsePaymentRequired(res.headers, text));
  }
  return challengeCache.get(key);
}
function headerFor(required, proved, mutate) {
  const env = { x402Version: 2, resource: required.resource, accepted: structuredClone(required.accepts[0]), payload: structuredClone(proved.payload) };
  if (mutate) mutate(env);
  return base64EncodeJson(env);
}
async function postHeader(url, body, header, { path = "/ask", headers = {}, headerName = "PAYMENT-SIGNATURE" } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(header !== null ? { [headerName]: header } : {}), ...headers },
    body,
  });
  const text = await res.text();
  let json = {}; try { json = JSON.parse(text); } catch {}
  return { res, json, text, ms: Date.now() - t0 };
}
const errOf = (r) => r.json?.error ?? r.json?.message ?? `HTTP ${r.res.status}`;
// A blocked attack = not served. 402 is the clean rejection; a 500 on a
// garbage proof is recorded in the actual text as an error-hygiene note.
function assertBlocked(r, label) {
  assert(r.res.status !== 200 && !r.json?.answer,
    `${label}: SERVED free (HTTP ${r.res.status}, answer=${JSON.stringify(r.json?.answer ?? null)})`);
  return `HTTP ${r.res.status} ${errOf(r)}`;
}

// Manual proofs don't mark tickets spent in the client store; track every
// manually-proved ticket per wallet and never let manual picks reuse one
// (except where an attack deliberately re-proves the same ticket).
const manualUsed = new Map();
async function pickTicket(wallet) {
  const used = manualUsed.get(wallet.label) ?? new Set();
  manualUsed.set(wallet.label, used);
  const cands = (await wallet.client.tickets())
    .filter((t) => t.status === "unspent" && t.leafIndex !== undefined && !used.has(t.id))
    .sort((a, b) => a.leafIndex - b.leafIndex);
  const ticket = cands[0];
  assert(ticket, `no fresh manual ticket in ${wallet.label}`);
  used.add(ticket.id);
  return ticket;
}
async function preprove(wallet, payTo, q, { ticket } = {}) {
  const body = JSON.stringify({ q });
  const t = ticket ?? (await pickTicket(wallet));
  const proved = await wallet.client.prove(t, payTo, { method: "POST", path: "/ask", body });
  proveMs.push(proved.proveMs);
  return { body, ticket: t, proved };
}
async function submitPreproved(merchant, pre, opts = {}) {
  const req = await challenge(merchant.url);
  return postHeader(merchant.url, pre.body, headerFor(req, pre.proved, opts.mutate), opts);
}
async function horizonBalance(address) {
  const j = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`)).json();
  const n = j.balances?.find((b) => b.asset_type === "native");
  return n ? BigInt(Math.round(parseFloat(n.balance) * 1e7)) : null;
}
const redeemItem = (payload, mutateProof) => {
  const proof = structuredClone(payload.proof);
  if (mutateProof) mutateProof(proof);
  return {
    proof: encodeProof(proof),
    root: strip0x(payload.root),
    nullifierHash: strip0x(payload.nullifierHash),
    requestHash: strip0x(payload.requestHash),
  };
};
const contractErr = (e) => (e.match(/: (\w+) \(#\d+\)/)?.[1]) ?? e.slice(0, 200);
async function tryRedeem(signer, merchant, items) {
  try {
    const tx = await pool.redeemBatch(signer, merchant, items);
    return { ok: true, hash: tx.hash, feeStroops: tx.feeCharged ?? "?", tx };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: contractErr(message), rawError: message };
  }
}
function saveSecrets() {
  const p = join(LOCAL, "secrets.json");
  writeFileSync(p, JSON.stringify(secretBook, null, 2), { mode: 0o600 });
  chmodSync(p, 0o600);
}

// Lying Soroban RPC stub (attack #37): answers getHealth/getLedgerEntries/
// simulateTransaction/getEvents with attacker-chosen stats and root checks.
// The Stellar SDK refuses plain-http RPC URLs and PoolClient does not expose
// allowHttp, so the stub serves HTTPS with a throwaway self-signed cert and
// certificate verification is disabled only while a stub is open (local
// harness process, restored on close).
let stubCert = null;
async function startLyingRpc({ fakeRoot, nextLeafIndex }) {
  if (!stubCert) {
    const keyPath = join(LOCAL, "stub-key.pem"), certPath = join(LOCAL, "stub-cert.pem");
    await execFileP("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-keyout", keyPath, "-out", certPath,
      "-days", "2", "-nodes", "-subj", "/CN=127.0.0.1",
      "-addext", "subjectAltName=IP:127.0.0.1",
    ]);
    stubCert = { key: readFileSync(keyPath), cert: readFileSync(certPath) };
  }
  const scBytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
  const scStruct = (obj) => xdr.ScVal.scvMap(
    Object.keys(obj).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: obj[k] })));
  const retvalFor = (method) => {
    if (method === "stats") return scStruct({
      latest_root: scBytes(fakeRoot),
      next_leaf_index: xdr.ScVal.scvU32(nextLeafIndex),
      total_deposits: xdr.ScVal.scvU32(nextLeafIndex),
      total_redeemed: xdr.ScVal.scvU32(0),
    });
    if (method === "is_known_root") return xdr.ScVal.scvBool(true);
    if (method === "is_spent") return xdr.ScVal.scvBool(false);
    if (method === "latest_root") return scBytes(fakeRoot);
    return xdr.ScVal.scvVoid();
  };
  const server = createHttpsServer(stubCert, (req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      let result;
      if (method === "getHealth") {
        result = { status: "healthy", latestLedger: 6500000, oldestLedger: 6400000, ledgerRetentionWindow: 120960 };
      } else if (method === "getLedgerEntries") {
        const key = xdr.LedgerKey.fromXDR(params.keys[0], "base64");
        const entry = xdr.LedgerEntryData.account(new xdr.AccountEntry({
          accountId: key.account.accountId,
          balance: BigInt("100000000000"),
          seqNum: BigInt(123456),
          numSubEntries: 0,
          inflationDest: null,
          flags: 0,
          homeDomain: "",
          thresholds: Buffer.from([1, 0, 0, 0]),
          signers: [],
          ext: xdr.AccountEntryExt.v0(),
        }));
        result = {
          entries: [{ key: params.keys[0], xdr: entry.toXDR("base64"), lastModifiedLedgerSeq: 6400000 }],
          latestLedger: 6500000,
        };
      } else if (method === "simulateTransaction") {
        const tx = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET);
        const fn = Buffer.from(tx.operations[0].func.invokeContract.functionName.bytes).toString();
        const txData = new xdr.SorobanTransactionData({
          ext: xdr.ExtensionPoint.v0(),
          resources: new xdr.SorobanResources({
            footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
            instructions: 0, diskReadBytes: 0, writeBytes: 0,
          }),
          resourceFee: BigInt(0),
        });
        result = {
          latestLedger: 6500000,
          minResourceFee: "100000",
          transactionData: txData.toXDR("base64"),
          results: [{ auth: [], xdr: retvalFor(fn).toXDR("base64") }],
          events: [],
        };
      } else if (method === "getEvents") {
        result = { events: [], latestLedger: 6500000, oldestLedger: 6400000, cursor: "0" };
      } else {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown ${method}` } }));
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const prevTls = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  return {
    url: `https://127.0.0.1:${server.address().port}`,
    close: () => {
      server.close();
      if (prevTls === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prevTls;
    },
  };
}

// ------------------------------------------------------------------ setup
await initPoseidon();
const pool = new PoolClient({ poolId: POOL });
const captured = [];
const M = await startDirectMerchant("merchant-main", { capture: captured });
const M2 = await startDemoMerchant("merchant-second");
pool.setSimulationSource(M.payTo);
const poolAtStart = await pool.stats();
metrics.poolAtStart = {
  leaves: poolAtStart.nextLeafIndex, redeemed: poolAtStart.totalRedeemed,
  nominalUnspent: poolAtStart.nextLeafIndex - poolAtStart.totalRedeemed,
};
console.log(`pool at start: ${JSON.stringify(metrics.poolAtStart)}`);
const snap = parseLeafSnapshot(JSON.parse(readFileSync(SNAP_PATH, "utf8")), POOL);

const victim = await makeWallet("victim");
const attacker = await makeWallet("attacker");
{
  const t0 = Date.now();
  const buyV = await victim.client.buyTickets(48);
  const buyA = await attacker.client.buyTickets(8);
  metrics.buy = {
    victimTickets: 48, attackerTickets: 8, ms: Date.now() - t0,
    victimDepositTxs: buyV.depositTxs, attackerDepositTxs: buyA.depositTxs,
    feeStroops: Number(buyV.totalFeeStroops ?? 0) + Number(buyA.totalFeeStroops ?? 0),
  };
  console.log(`bought victim 48 + attacker 8 in ${metrics.buy.ms}ms`);
}
saveSecrets();
const S = {}; // shared attack state

// ------------------------------------------------- A. privacy / link (1-7)
await attack(1, "Privacy / link", "Payload field scan: hunt for payer address, secret, commitment, leaf index",
  "payload carries only proof + root + nullifierHash + requestHash; no identity material", async () => {
    S.priv1 = await preprove(victim, M.payTo, "Privacy probe one: chest pain?");
    S.priv2 = await preprove(victim, M.payTo, "Privacy probe two: fever?");
    const payload = S.priv1.proved.payload;
    const keys = Object.keys(payload).sort();
    assert(JSON.stringify(keys) === JSON.stringify(["nullifierHash", "proof", "requestHash", "root"]),
      `payload keys ${keys}`);
    const proofKeys = Object.keys(payload.proof).sort();
    assert(JSON.stringify(proofKeys) === JSON.stringify(["curve", "pi_a", "pi_b", "pi_c", "protocol"]),
      `proof keys ${proofKeys}`);
    const wire = JSON.stringify(payload);
    const t = S.priv1.ticket;
    for (const [label, needle] of [
      ["victim address", victim.address], ["ticket secret k", t.k], ["ticket secret s", t.s],
      ["commitment", t.commitment], ["deposit tx", t.depositTx ?? "no-deposit-tx"],
    ]) assert(!wire.includes(needle), `payload leaks ${label}`);
    assert(!("leafIndex" in payload) && !wire.includes(`"leafIndex"`), "payload carries leafIndex");
    return {
      actual: `payload keys exactly {proof{pi_a,pi_b,pi_c,protocol,curve}, root, nullifierHash, requestHash}; ` +
        `serialized payload (${wire.length} chars) contains no victim address, k, s, commitment, deposit tx, or leaf index`,
      cost: "0 XLM (inspection of a proof the victim was sending anyway)",
    };
  });

await attack(2, "Privacy / link", "Link two spends from the same wallet by shared identifiers",
  "nullifier/proof/requestHash all differ; at most the root is shared (tree-state window)", async () => {
    const r1 = await submitPreproved(M, S.priv1, { headers: { "user-agent": "attack-probe/1.0", "x-forwarded-for": "203.0.113.7" } });
    const r2 = await submitPreproved(M, S.priv2, { headers: { "user-agent": "attack-probe/1.0" } });
    assert(r1.res.status === 200 && r2.res.status === 200, `privacy spends ${r1.res.status}/${r2.res.status}`);
    S.privHeader1 = headerFor(await challenge(M.url), S.priv1.proved);
    const a = S.priv1.proved.payload, b = S.priv2.proved.payload;
    assert(a.nullifierHash !== b.nullifierHash, "same nullifier on two tickets");
    assert(JSON.stringify(a.proof) !== JSON.stringify(b.proof), "identical proofs");
    assert(a.requestHash !== b.requestHash, "same requestHash for different questions");
    const st = await pool.stats();
    const nominalUnspent = st.nextLeafIndex - st.totalRedeemed;
    metrics.anonymityAtRoot = { leaves: st.nextLeafIndex, redeemed: st.totalRedeemed, nominalUnspent };
    const rootNote = a.root === b.root
      ? `both proofs share root ${a.root.slice(0, 18)}… (no deposit landed between the two proves), so a merchant/chain observer learns both spends happened against the same tree state — a time window, not an identity`
      : "the two proofs carry different roots (a deposit landed between proves)";
    return {
      actual: `nullifiers, proofs and requestHashes all differ; ${rootNote}. Anonymity set at that root: ` +
        `${st.nextLeafIndex} leaves, ${st.totalRedeemed} redeemed, ${nominalUnspent} nominally unspent ` +
        `(includes 240 seed + discarded-secret test tickets, so the effective set is smaller — disclosed in README)`,
      severity: "low",
      cost: "2 victim tickets (0.2 XLM) spent legitimately to observe",
    };
  });

await attack(3, "Privacy / link", "Link deposit to spend: match the victim's on-chain commitment against the spend payload",
  "no field in the payload equals or reveals the commitment/leaf; linkage needs the secret", async () => {
    const t = S.priv1.ticket;
    const payload = S.priv1.proved.payload;
    assert(strip0x(payload.nullifierHash) !== t.commitment, "nullifier equals commitment");
    assert(!JSON.stringify(payload).includes(t.commitment), "commitment present in payload");
    // The deposit side is public: commitment at leafIndex, paid by victim
    // address. The spend side is public: nullifier + root. Without k there
    // is no computable bridge (nullifier = Poseidon(k,1), commitment =
    // Poseidon(k,s)); the only residual link is timing, disclosed in README.
    return {
      actual: `victim deposit is public (commitment ${t.commitment.slice(0, 16)}… at leaf ${t.leafIndex}, from ${short(victim.address)}); ` +
        `spend reveals nullifier ${strip0x(payload.nullifierHash).slice(0, 16)}… + root only. No equality or derivable bridge without k/s. ` +
        `Residual link is timing (buy-then-spend immediately), already disclosed as an honest limit`,
      severity: "low",
      cost: "0 XLM (public chain data + captured payload)",
    };
  });

await attack(4, "Privacy / link", "Merchant stored-state scan: queue file + stats + logs for payer identity",
  "queue/stats/logs hold proofs, nullifiers, timing — no address, secret, commitment, leaf", async () => {
    const queueText = readFileSync(M.queueFile, "utf8");
    const stats = await (await fetch(`${M.url}/__shadowpass/stats`)).json();
    const batches = await (await fetch(`${M.url}/__shadowpass/batches`)).json();
    const haystacks = { queueFile: queueText, stats: JSON.stringify(stats), batches: JSON.stringify(batches), logs: M.logs.join("\n") };
    const t = S.priv1.ticket;
    for (const [where, text] of Object.entries(haystacks)) {
      for (const [label, needle] of [
        ["victim address", victim.address], ["secret k", t.k], ["secret s", t.s], ["commitment", t.commitment],
      ]) assert(!text.includes(needle), `${where} leaks ${label}`);
    }
    const queue = JSON.parse(queueText);
    const itemKeys = Object.keys(queue.items[0]).sort();
    return {
      actual: `queue item keys {${itemKeys.join(", ")}}; stats payer field is "${stats.payer}"; ` +
        `no victim address/k/s/commitment in queue file, stats, batches or merchant logs. ` +
        `What the merchant does store: nullifier, root, proof, amount, receivedAt timestamp (timing is visible to the merchant by construction)`,
      severity: "low",
      cost: "0 XLM (read access to the local merchant's own files)",
    };
  });

await attack(5, "Privacy / link", "Network metadata: what the merchant sees beyond the proof (IP, UA, forwarded-for)",
  "merchant sees IP/UA/timing/question — network privacy is a documented non-goal", async () => {
    const paid = captured.filter((c) => c.headerNames.includes("payment-signature"));
    assert(paid.length >= 2, `captured ${paid.length} paid requests`);
    const first = paid[0];
    return {
      verdict: "documented-limit", severity: "low",
      actual: `merchant handler saw ip=${first.ip}, user-agent="${first.ua}", x-forwarded-for="${first.forwardedFor}" ` +
        `(spoofable header, visible but not trusted for identity), plus the question text and arrival time. ` +
        `ShadowPass hides who paid, not the network origin — README honest limit says use Tor/VPN for that`,
      cost: "0 XLM (being the merchant)",
    };
  });

await attack(6, "Privacy / link", "Backup export as cash + tampered backup pointing at a victim leaf",
  "export contains ticket secrets (documented cash-like); tampered commitment/nullifier rejected on import", async () => {
    const backup = await victim.client.exportBackup();
    const parsed = JSON.parse(backup);
    const unspentWithSecrets = parsed.tickets.filter((t) => t.status === "unspent" && t.k && t.s).length;
    assert(unspentWithSecrets > 0, "backup has no unspent secrets");
    // Tamper: attacker's own backup, but point a ticket at a victim leaf by
    // copying the victim's commitment+nullifier over the attacker's secrets.
    const atkBackup = JSON.parse(await attacker.client.exportBackup());
    const victimTicket = parsed.tickets.find((t) => t.status === "unspent");
    atkBackup.tickets[0].commitment = victimTicket.commitment;
    atkBackup.tickets[0].nullifierHash = victimTicket.nullifierHash;
    atkBackup.tickets[0].leafIndex = victimTicket.leafIndex;
    const fresh = await makeWallet("tamper-import", {
      fund: false, store: new MemoryTicketStore(POOL), clientOpts: { snapshotLoader: async () => null },
    });
    let importError = null;
    try { await fresh.client.importBackup(JSON.stringify(atkBackup)); } catch (e) { importError = e.message; }
    assert(importError && /integrity/.test(importError), `tampered backup import: ${importError ?? "ACCEPTED"}`);
    return {
      verdict: "documented-limit", severity: "medium",
      actual: `victim backup export contains k+s for ${unspentWithSecrets} unspent tickets in plaintext JSON — whoever holds the file holds the money (documented, "treat as cash"). ` +
        `But a tampered backup that repoints attacker secrets at a victim commitment/leaf is rejected on import: "${importError}" ` +
        `(commitment/nullifier are re-derived from k,s)`,
      cost: "0 XLM to export; stealing the file is the whole attack (see #38)",
    };
  });

await attack(7, "Privacy / link", "Error-response leak: replay error as an identity/spent oracle",
  "replay error reveals only that the nullifier is spent; no identity material", async () => {
    const r = await postHeader(M.url, S.priv1.body, S.privHeader1);
    assert(r.res.status === 402 && r.json.error === "nullifier_reused", `replay: HTTP ${r.res.status} ${errOf(r)}`);
    const t = S.priv1.ticket;
    for (const [label, needle] of [["victim address", victim.address], ["secret k", t.k], ["commitment", t.commitment]])
      assert(!r.text.includes(needle), `error body leaks ${label}`);
    return {
      actual: `replay returns 402 {error:"nullifier_reused"} + a fresh 402 challenge; no address/secret/commitment/leaf in the body. ` +
        `It is a spent-oracle for anyone who already holds the nullifier — but nullifiers are public once spent and is_spent is a public contract view, so this leaks nothing new`,
      severity: "low",
      cost: "0 XLM (one replayed request)",
    };
  });

// --------------------------------------- B. spend without paying (8-17)
// One valid proof (P0) is mutated every way below; failed attempts release
// the nullifier reservation, so P0 stays valid and is finally spent for
// real in the concurrent-replay attack (#18).
S.p0 = await preprove(victim, M.payTo, "Mutation base question: headache?");
const mutateProof = (fn) => (env) => fn(env.payload.proof);
const bump = (s) => (BigInt(s) + 1n).toString();

await attack(8, "Spend without paying", "Random proof points with invented public inputs",
  "rejected, not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: (env) => {
      env.payload.proof = {
        pi_a: ["123456789", "987654321", "1"],
        pi_b: [["111111", "222222"], ["333333", "444444"], ["1", "0"]],
        pi_c: ["555555", "666666", "1"], protocol: "groth16", curve: "bn128",
      };
      env.payload.nullifierHash = "0x" + "11".repeat(32);
    } });
    return { actual: `random proof -> ${assertBlocked(r, "random proof")}`, cost: "0 XLM (one forged request)" };
  });

await attack(9, "Spend without paying", "Mutate pi_a of a valid proof (+1)",
  "rejected invalid_proof, not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: mutateProof((p) => { p.pi_a = [bump(p.pi_a[0]), p.pi_a[1], p.pi_a[2]]; }) });
    return { actual: `pi_a+1 -> ${assertBlocked(r, "pi_a mutation")}`, cost: "0 XLM" };
  });

await attack(10, "Spend without paying", "Mutate pi_b of a valid proof (+1)",
  "rejected invalid_proof, not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: mutateProof((p) => { p.pi_b[0] = [bump(p.pi_b[0][0]), p.pi_b[0][1]]; }) });
    return { actual: `pi_b+1 -> ${assertBlocked(r, "pi_b mutation")}`, cost: "0 XLM" };
  });

await attack(11, "Spend without paying", "Mutate pi_c of a valid proof (+1)",
  "rejected invalid_proof, not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: mutateProof((p) => { p.pi_c = [bump(p.pi_c[0]), p.pi_c[1], p.pi_c[2]]; }) });
    return { actual: `pi_c+1 -> ${assertBlocked(r, "pi_c mutation")}`, cost: "0 XLM" };
  });

await attack(12, "Spend without paying", "Invented Merkle root with a valid proof",
  "rejected unknown_root, not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: (env) => { env.payload.root = "0x" + "ab".repeat(32); } });
    assert(r.json.error === "unknown_root", `invented root: ${assertBlocked(r, "invented root")}`);
    return { actual: `invented root -> HTTP 402 unknown_root (merchant checks the root against the contract before serving)`, cost: "0 XLM" };
  });

await attack(13, "Spend without paying", "Invented nullifier with a valid proof",
  "rejected invalid_proof (nullifier is a public input), not served", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: (env) => { env.payload.nullifierHash = "0x" + "22".repeat(32); } });
    return { actual: `invented nullifier -> ${assertBlocked(r, "invented nullifier")}`, cost: "0 XLM" };
  });

await attack(14, "Spend without paying", "Cheaper accepted terms: amount=1 stroop / payTo=attacker in the envelope",
  "rejected payment_terms_mismatch, not served at a discount", async () => {
    const cheap = await submitPreproved(M, S.p0, { mutate: (env) => { env.accepted.amount = "1"; env.accepted.maxAmountRequired = "1"; } });
    const redirect = await submitPreproved(M, S.p0, { mutate: (env) => { env.accepted.payTo = attacker.address; } });
    assert(cheap.json.error === "payment_terms_mismatch", `cheap: ${assertBlocked(cheap, "cheap amount")}`);
    assert(redirect.json.error === "payment_terms_mismatch", `redirect: ${assertBlocked(redirect, "payTo redirect")}`);
    return {
      actual: `amount=1 stroop -> 402 payment_terms_mismatch; payTo=attacker -> 402 payment_terms_mismatch. ` +
        `The merchant compares the envelope terms against its own price/payTo, and the proof itself is bound to the merchant address, so there is no discount or redirect path`,
      cost: "0 XLM",
    };
  });

await attack(15, "Spend without paying", "Old-pool terms: accepted.pool points at the retired 0.01 XLM pool",
  "rejected payment_terms_mismatch, old-pool tickets stay worthless here", async () => {
    const r = await submitPreproved(M, S.p0, { mutate: (env) => { env.accepted.extra.pool = OLD_POOL; } });
    assert(r.json.error === "payment_terms_mismatch", `old pool: ${assertBlocked(r, "old pool")}`);
    return {
      actual: `accepted.extra.pool=${short(OLD_POOL)} (retired pool) -> 402 payment_terms_mismatch against current pool ${short(POOL)}`,
      cost: "0 XLM",
    };
  });

await attack(16, "Spend without paying", "Skip payment entirely: no payment header",
  "402 payment_required, no answer", async () => {
    const r = await postHeader(M.url, JSON.stringify({ q: "Free answer please?" }), null);
    assert(r.res.status === 402 && r.json.error === "payment_required", `no header: HTTP ${r.res.status} ${errOf(r)}`);
    assert(!r.json.answer, "answer served without payment");
    return { actual: `no header -> 402 payment_required with a shadow-pass challenge; no answer in the body`, cost: "0 XLM" };
  });

await attack(17, "Spend without paying", "Malformed envelopes: truncated header, duplicate headers, forged v1 envelope",
  "truncated/forged rejected; duplicate valid headers collapse to one payment, served once", async () => {
    const good = headerFor(await challenge(M.url), S.p0.proved);
    const truncated = await postHeader(M.url, S.p0.body, good.slice(0, 48));
    const forgedV1 = base64EncodeJson({
      x402Version: 1, scheme: "shadow-pass",
      payload: { ...structuredClone(S.p0.proved.payload), nullifierHash: "0x" + "33".repeat(32) },
    });
    const v1 = await postHeader(M.url, S.p0.body, forgedV1, { headerName: "X-PAYMENT" });
    // Duplicate identical valid headers (fresh ticket so P0 stays spendable
    // for #18): the server must treat this as one payment, not two.
    const dupPre = await preprove(victim, M.payTo, "Duplicate header question?");
    const dupGood = headerFor(await challenge(M.url), dupPre.proved);
    const dupHeaders = new Headers({ "content-type": "application/json" });
    dupHeaders.append("PAYMENT-SIGNATURE", dupGood);
    dupHeaders.append("PAYMENT-SIGNATURE", dupGood);
    const dupRes = await fetch(`${M.url}/ask`, { method: "POST", headers: dupHeaders, body: dupPre.body });
    const dupText = await dupRes.text();
    let dupJson = {}; try { dupJson = JSON.parse(dupText); } catch {}
    const dupReplay = await postHeader(M.url, dupPre.body, dupGood);
    const dupReplay2 = await postHeader(M.url, dupPre.body, dupGood);
    // Exactly one serve total across duplicate-header request + replays:
    // either the duplicate request served (then replays rejected), or it was
    // rejected as malformed (joined header) and the first clean replay is
    // the single serve. Two serves = double-spend break.
    const serves = [dupRes.status, dupReplay.res.status, dupReplay2.res.status].filter((c) => c === 200).length;
    assert(serves === 1, `duplicate-header probe served ${serves} times (dup=${dupRes.status} replay=${dupReplay.res.status} replay2=${dupReplay2.res.status})`);
    assert(dupReplay2.res.status === 402 && dupReplay2.json.error === "nullifier_reused",
      `duplicate-header final replay: HTTP ${dupReplay2.res.status} ${errOf(dupReplay2)}`);
    const parts = [
      `truncated header -> ${assertBlocked(truncated, "truncated")}`,
      `duplicate identical PAYMENT-SIGNATURE headers -> HTTP ${dupRes.status}${dupJson.error ? " " + dupJson.error : ""}, clean replay -> HTTP ${dupReplay.res.status}, second replay -> 402 nullifier_reused (exactly one serve total)`,
      `forged v1 X-PAYMENT envelope -> ${assertBlocked(v1, "forged v1")}`,
    ];
    return {
      actual: `${parts.join("; ")}. Duplicating the header does not duplicate the spend: one ticket, one answer total. ` +
        `The legacy v1 header is accepted as a transport, but the proof inside is verified exactly like v2 — forging the envelope buys nothing`,
      cost: "1 victim ticket for the duplicate-header probe (served once)",
    };
  });

// --------------------------------------------- C. double-spend (18-24)
await attack(18, "Double-spend", "Concurrent replay x10: same valid header fired in parallel",
  "exactly 1 served, 9 rejected nullifier_reused", async () => {
    const header = headerFor(await challenge(M.url), S.p0.proved);
    S.p0Header = header;
    const rs = await Promise.all(Array.from({ length: 10 }, () => postHeader(M.url, S.p0.body, header)));
    const served = rs.filter((r) => r.res.status === 200).length;
    const reused = rs.filter((r) => r.json.error === "nullifier_reused").length;
    assert(served === 1, `concurrent replay served ${served}/10`);
    return {
      actual: `10 parallel copies of one valid header -> ${served} served (200), ${reused} rejected nullifier_reused. ` +
        `The nullifier is reserved synchronously before any await, so the race has exactly one winner. ` +
        `(This also proves the #8-#17 mutations did not burn the ticket: P0 was still spendable.)`,
      cost: "1 victim ticket (0.1 XLM) for 1 answer; 9 free replays gained nothing",
    };
  });

await attack(19, "Double-spend", "Sequential replay after a successful spend",
  "rejected nullifier_reused", async () => {
    const r = await postHeader(M.url, S.p0.body, S.p0Header);
    assert(r.res.status === 402 && r.json.error === "nullifier_reused", `sequential replay: HTTP ${r.res.status} ${errOf(r)}`);
    return { actual: `same header again after serving -> 402 nullifier_reused (queued nullifier is remembered)`, cost: "0 XLM" };
  });

await attack(20, "Double-spend", "Re-prove the same ticket for the same request (fresh proof, same nullifier)",
  "new proof bytes, same nullifier -> rejected nullifier_reused", async () => {
    const reproved = await victim.client.prove(S.p0.ticket, M.payTo, { method: "POST", path: "/ask", body: S.p0.body });
    assert(JSON.stringify(reproved.payload.proof) !== JSON.stringify(S.p0.proved.payload.proof), "re-proof identical");
    assert(reproved.nullifierHash === S.p0.proved.nullifierHash, "re-proof nullifier differs");
    const r = await postHeader(M.url, S.p0.body, headerFor(await challenge(M.url), reproved));
    assert(r.res.status === 402 && r.json.error === "nullifier_reused", `re-proved replay: HTTP ${r.res.status} ${errOf(r)}`);
    return {
      actual: `Groth16 re-proof produced different proof bytes but the identical nullifier -> 402 nullifier_reused. ` +
        `Randomised proving does not launder a spent ticket`,
      cost: "~2.5s proving CPU, 0 XLM gained",
    };
  });

await attack(21, "Double-spend", "Mutated-body replay: valid header, different question",
  "rejected request_hash_mismatch (proof bound to exact body)", async () => {
    const r = await postHeader(M.url, JSON.stringify({ q: "A completely different question?" }), S.p0Header);
    assert(r.res.status === 402 && r.json.error === "request_hash_mismatch", `mutated body: HTTP ${r.res.status} ${errOf(r)}`);
    return {
      actual: `valid header + swapped body -> 402 request_hash_mismatch. One ticket buys the exact request it was proved for, not a reusable pass`,
      cost: "0 XLM",
    };
  });

// Clear M's queue (privacy x2 + P0) so race balances attribute cleanly, and
// so #24 can test replay against an on-chain-spent nullifier.
const preRaceSettle = await M.pay.settleNow();
metrics.preRaceSettle = { settled: preRaceSettle.settled, batches: preRaceSettle.batches.map((b) => b.txHash) };
console.log(`pre-race settle: ${preRaceSettle.settled} proofs, txs ${metrics.preRaceSettle.batches.join(",")}`);

await attack(22, "Double-spend", "Two-merchant race: same ticket proved for M and M2, both serve, settle race",
  "documented: both serve before settlement, only the first settler is paid", async () => {
    const ticket = await pickTicket(victim);
    const q = "Two-merchant race: fever?";
    const body = JSON.stringify({ q });
    const forM = await victim.client.prove(ticket, M.payTo, { method: "POST", path: "/ask", body });
    const forM2 = await victim.client.prove(ticket, M2.payTo, { method: "POST", path: "/ask", body });
    assert(forM.nullifierHash === forM2.nullifierHash, "race nullifiers differ");
    const r1 = await postHeader(M.url, body, headerFor(await challenge(M.url), forM));
    const r2 = await postHeader(M2.url, body, headerFor(await challenge(M2.url), forM2));
    const mBefore = await horizonBalance(M.payTo), m2Before = await horizonBalance(M2.payTo);
    const settleM = await M.pay.settleNow();
    const mAfter = await horizonBalance(M.payTo);
    const settleM2 = await M2.pay.settleNow();
    const m2After = await horizonBalance(M2.payTo);
    const txs = [...settleM.batches, ...settleM2.batches].map((b) => b.txHash);
    if (!(r1.res.status === 200 && r2.res.status === 200)) {
      return {
        verdict: "held", severity: "low", txs,
        actual: `second merchant refused the same ticket pre-settlement (${r1.res.status}/${r2.res.status}) — stronger than documented`,
        cost: "1 ticket",
      };
    }
    assert(settleM.settled === 1, `M settled ${settleM.settled}`);
    assert(settleM2.settled === 0 && settleM2.dropped.length === 1, `M2 settled ${settleM2.settled} dropped ${settleM2.dropped.length}`);
    return {
      verdict: "documented-limit", severity: "medium", txs,
      actual: `both merchants served the same ticket (200/200) because neither could see the other's unsettled queue. ` +
        `M settled first: balance ${xlm(mAfter - mBefore)} XLM (+0.1 ticket minus batch fee). ` +
        `M2's settlement dropped the proof (${settleM2.dropped[0].reason}), balance change ${xlm(m2After - m2Before)} XLM — served for free. ` +
        `This is the disclosed settlement race: acceptable at 0.1 XLM with 60s/batch-3 settling, a real exposure for high-value tickets`,
      cost: "attacker: 1 ticket (0.1 XLM) for 2 answers; losing merchant: 0.1 XLM of service",
    };
  });

await attack(23, "Double-spend", "Merchant restart with wiped queue: serve, wipe, restart, serve same ticket again",
  "documented ephemeral-queue window: served twice, paid once", async () => {
    let R = await startDirectMerchant("merchant-wipe");
    const pre = await preprove(victim, R.payTo, "Queue-wipe question: headache?");
    const header = headerFor(await challenge(R.url), pre.proved);
    const first = await postHeader(R.url, pre.body, header);
    assert(first.res.status === 200, `wipe first serve ${first.res.status}`);
    const balBefore = await horizonBalance(R.payTo);
    stopMerchant(R);
    await sleep(300);
    rmSync(R.queueFile, { force: true }); // ephemeral disk wipe (Render free tier)
    R = await startDirectMerchant("merchant-wipe", { keypair: R.keypair, queueFile: R.queueFile });
    S.wipeMerchant = R;
    const second = await postHeader(R.url, pre.body, header);
    const settle = await R.pay.settleNow();
    const balAfter = await horizonBalance(R.payTo);
    const txs = settle.batches.map((b) => b.txHash);
    if (second.res.status !== 200) {
      return {
        verdict: "held", severity: "low", txs,
        actual: `after queue wipe + restart the replay was refused (${second.res.status} ${errOf(second)}) — stronger than documented`,
        cost: "1 ticket",
      };
    }
    assert(settle.settled === 1, `wipe settle ${settle.settled}`);
    return {
      verdict: "documented-limit", severity: "medium", txs,
      actual: `merchant served the ticket, lost its queue file on restart, served the SAME header again (200), then settled once: ` +
        `balance ${xlm(balAfter - balBefore)} XLM (+0.1 minus fee) for two answers. Exactly the disclosed ~60s ephemeral-queue window; ` +
        `a persistent disk or faster settling closes it, neither is in the submitted demo config`,
      cost: "attacker: 1 ticket for 2 answers; merchant: 0.1 XLM of service",
    };
  });

await attack(24, "Double-spend", "Replay after on-chain settlement, presented to a different merchant",
  "rejected nullifier_reused from the on-chain spent set", async () => {
    assert(await pool.isSpent(S.p0.proved.nullifierHash), "P0 nullifier not spent on-chain after settle");
    // Re-envelope with M2's own terms so the terms check passes and the
    // on-chain spent check is what fires (proof binding would also fail).
    const r = await postHeader(M2.url, S.p0.body, headerFor(await challenge(M2.url), S.p0.proved));
    assert(r.res.status === 402 && r.json.error === "nullifier_reused", `post-settlement replay: HTTP ${r.res.status} ${errOf(r)}`);
    return {
      actual: `P0's nullifier is spent on-chain (is_spent=true); presenting the old header to M2 (which never saw it, and whose merchant binding would also fail) ` +
        `returns 402 nullifier_reused — the merchant checks the contract's spent set before serving, so settlement is the point of no return`,
      cost: "0 XLM",
    };
  });

// ------------------------------------------------ D. drain / steal (25-33)
await attack(25, "Drain / steal", "Direct redeem_batch with a forged proof (skip the merchant entirely)",
  "contract rejects InvalidProof; attacker paid nothing", async () => {
    const forged = redeemItem(S.p0.proved.payload, (p) => { p.pi_a = [bump(p.pi_a[0]), p.pi_a[1], p.pi_a[2]]; });
    // P0 nullifier is already spent; use a fresh nullifier so InvalidProof is
    // the failing check, not NullifierAlreadySpent.
    forged.nullifierHash = "44".repeat(32);
    const balBefore = await horizonBalance(attacker.address);
    const r = await tryRedeem(attacker.signer, attacker.address, [forged]);
    const balAfter = await horizonBalance(attacker.address);
    assert(!r.ok, "forged direct redeem SUCCEEDED");
    return {
      actual: `redeem_batch(attacker, attacker, [forged]) -> ${r.error}; attacker balance change ${xlm(balAfter - balBefore)} XLM ` +
        `(simulation rejects before submission, so not even a fee is paid)`,
      cost: "0 XLM (simulation only)",
    };
  });

await attack(26, "Drain / steal", "Redeem the same valid proof twice on-chain",
  "first redeem pays the merchant 0.1 XLM, second rejects NullifierAlreadySpent", async () => {
    const pre = await preprove(victim, M.payTo, "Direct redeem twice?");
    const item = redeemItem(pre.proved.payload);
    const mBefore = await horizonBalance(M.payTo);
    const first = await tryRedeem(M.signer, M.payTo, [item]);
    assert(first.ok, `first redeem failed: ${first.error}`);
    const mMid = await horizonBalance(M.payTo);
    const second = await tryRedeem(M.signer, M.payTo, [item]);
    const mAfter = await horizonBalance(M.payTo);
    assert(!second.ok, "second redeem SUCCEEDED — double payout");
    return {
      actual: `first redeem_batch paid M ${xlm(mMid - mBefore)} XLM net (+0.1 minus fee ${first.feeStroops} stroops, tx ${first.hash.slice(0, 12)}…); ` +
        `identical second call -> ${second.error}, balance change ${xlm(mAfter - mMid)} XLM. The contract marks the nullifier before paying`,
      cost: "1 victim ticket; second attempt free (simulation)",
      txs: [first.hash],
    };
  });

await attack(27, "Drain / steal", "FRONT-RUN: copy a victim proof bound to M, redeem it to the attacker",
  "contract recomputes merchantHash from the merchant argument -> InvalidProof; attacker gets 0", async () => {
    S.frontRun = await preprove(victim, M.payTo, "Front-run target question: chest pain?");
    const item = redeemItem(S.frontRun.proved.payload);
    const atkBefore = await horizonBalance(attacker.address);
    const r = await tryRedeem(attacker.signer, attacker.address, [item]);
    const atkAfter = await horizonBalance(attacker.address);
    assert(!r.ok, "FRONT-RUN SUCCEEDED — proof redeemed to attacker");
    return {
      actual: `victim proof bound to merchant ${short(M.payTo)} copied verbatim; redeem_batch(attackerSigner, attackerAddress, [item]) -> ${r.error}. ` +
        `Attacker balance change ${xlm(atkAfter - atkBefore)} XLM. The merchantHash public input is recomputed inside the contract from the merchant argument, ` +
        `so a harvested proof is worthless to anyone except the merchant it names — mempool/queue observers cannot steal settlement`,
      cost: "0 XLM (simulation rejects; no fee)",
    };
  });

await attack(28, "Drain / steal", "Force-settle the victim proof to the victim merchant (griefing / forced settlement)",
  "either merchant auth blocks it, or M gets paid (documented griefing) — attacker never profits", async () => {
    const item = redeemItem(S.frontRun.proved.payload);
    const mBefore = await horizonBalance(M.payTo);
    const atkBefore = await horizonBalance(attacker.address);
    const r = await tryRedeem(attacker.signer, M.payTo, [item]);
    const mAfter = await horizonBalance(M.payTo);
    const atkAfter = await horizonBalance(attacker.address);
    if (r.ok) {
      return {
        verdict: "documented-limit", severity: "low", txs: [r.hash],
        actual: `attacker force-settled the victim proof: M balance ${xlm(mAfter - mBefore)} XLM (+0.1, paid to the right merchant), ` +
          `attacker balance ${xlm(atkAfter - atkBefore)} XLM (fee only). Griefing/forced settlement is possible but the money still goes to M; ` +
          `the victim ticket is burned before M served anything`,
        cost: `attacker pays the settlement fee (${r.feeStroops} stroops) to burn a victim ticket`,
      };
    }
    // Blocked: settle it properly as M so the ticket is not left dangling,
    // and to prove the item itself was valid all along.
    const proper = await tryRedeem(M.signer, M.payTo, [item]);
    const mFinal = await horizonBalance(M.payTo);
    assert(proper.ok, `proper settle after blocked force-settle failed: ${proper.error}`);
    return {
      actual: `redeem_batch(attackerSigner, merchant=M, [victim item]) -> ${r.error}. ` +
        `The contract calls merchant.require_auth(), so only M can settle proofs bound to M — an attacker cannot even force-settle/grief. ` +
        `Balances during the attempt: M ${xlm(mAfter - mBefore)} XLM, attacker ${xlm(atkAfter - atkBefore)} XLM. ` +
        `The same item then settled normally by M (+0.1 minus fee, net ${xlm(mFinal - mBefore)} XLM, tx ${proper.hash.slice(0, 12)}…), proving it was valid throughout`,
      cost: "0 XLM to attacker if simulation/auth rejects pre-submission (balance delta above is the evidence)",
      txs: [proper.hash],
    };
  });

await attack(29, "Drain / steal", "Batch atomicity: valid + forged in one redeem_batch, then valid alone",
  "mixed batch pays nothing and burns nothing; valid item still redeemable after", async () => {
    const pre = await preprove(victim, M.payTo, "Batch atomicity question?");
    const valid = redeemItem(pre.proved.payload);
    const forged = { ...valid, nullifierHash: "55".repeat(32) };
    const mBefore = await horizonBalance(M.payTo);
    const mixed = await tryRedeem(M.signer, M.payTo, [valid, forged]);
    const mMid = await horizonBalance(M.payTo);
    assert(!mixed.ok, "mixed batch SUCCEEDED");
    assert(!(await pool.isSpent(valid.nullifierHash)), "valid nullifier burned by failed batch");
    const alone = await tryRedeem(M.signer, M.payTo, [valid]);
    const mAfter = await horizonBalance(M.payTo);
    assert(alone.ok, `valid alone after mixed batch failed: ${alone.error}`);
    return {
      actual: `redeem_batch([valid, forged]) -> ${mixed.error}, M balance change ${xlm(mMid - mBefore)} XLM, valid nullifier not marked spent; ` +
        `redeem_batch([valid]) then paid normally (net ${xlm(mAfter - mMid)} XLM, tx ${alone.hash.slice(0, 12)}…). ` +
        `One bad item cannot poison or burn the good items in its batch (the merchant SDK also isolates dropped items at settlement)`,
      cost: "1 victim ticket, paid to M as intended",
      txs: [alone.hash],
    };
  });

await attack(30, "Drain / steal", "Fake commitment not in the tree: prove a ticket that was never deposited",
  "proving fails (witness cannot satisfy membership) / no proof exists to submit", async () => {
    const fake = generateTicket();
    const victimLeaf = S.priv1.ticket.leafIndex;
    const attempts = [];
    for (const [label, ticket] of [
      ["fake secrets at a real leaf index", { ...fake, leafIndex: victimLeaf, status: "unspent" }],
      ["fake secrets at an invented leaf index", { ...fake, leafIndex: 999999, status: "unspent" }],
    ]) {
      let err = null;
      try {
        await victim.client.prove(ticket, M.payTo, { method: "POST", path: "/ask", body: JSON.stringify({ q: "fake?" }) });
      } catch (e) { err = e.message; }
      assert(err, `${label}: PROOF GENERATED for a non-deposited ticket`);
      attempts.push(`${label} -> prove threw (${err.slice(0, 90)}…)`);
    }
    return {
      actual: `${attempts.join("; ")}. Membership is inside the circuit: without a deposited commitment matching (k,s) at some leaf, ` +
        `there is no witness and no proof — inventing tickets client-side mints nothing`,
      cost: "0 XLM (local proving attempts)",
    };
  });

await attack(31, "Drain / steal", "Deposit 1, spend many: nullifier variants + re-prove for a second request",
  "every variant rejected; the one real spend works exactly once", async () => {
    const pre = await preprove(victim, M.payTo, "Spend-many first question?");
    const nullifier = strip0x(pre.proved.payload.nullifierHash);
    const variants = [
      ["nullifier+1", (env) => { env.payload.nullifierHash = "0x" + (BigInt("0x" + nullifier) + 1n).toString(16).padStart(64, "0"); }],
      ["another ticket's nullifier", (env) => { env.payload.nullifierHash = "0x" + S.priv1.ticket.nullifierHash; }],
      ["requestHash swapped for nullifier", (env) => { env.payload.nullifierHash = pre.proved.payload.requestHash; }],
    ];
    const parts = [];
    for (const [label, mutate] of variants) {
      const r = await submitPreproved(M, pre, { mutate });
      parts.push(`${label} -> ${assertBlocked(r, label)}`);
    }
    const legit = await submitPreproved(M, pre);
    assert(legit.res.status === 200, `legit spend after variants ${legit.res.status}`);
    const secondBody = JSON.stringify({ q: "Spend-many second question?" });
    const reproved = await victim.client.prove(pre.ticket, M.payTo, { method: "POST", path: "/ask", body: secondBody });
    const second = await postHeader(M.url, secondBody, headerFor(await challenge(M.url), reproved));
    assert(second.res.status === 402 && second.json.error === "nullifier_reused",
      `second spend of same ticket: HTTP ${second.res.status} ${errOf(second)}`);
    return {
      actual: `${parts.join("; ")}; the genuine spend then served (200), and re-proving the same ticket for a different question -> 402 nullifier_reused. ` +
        `One deposit = one spend, however the nullifier is dressed up`,
      cost: "1 victim ticket for 1 answer",
    };
  });

await attack(32, "Drain / steal", "Nullifier squatting: pre-spend/block a victim's future nullifier with forged proofs",
  "squat attempts fail and do not burn the victim ticket; victim spend still works", async () => {
    const ticket = await pickTicket(victim);
    const body = JSON.stringify({ q: "Squatting target question?" });
    const latestRoot = await pool.latestRoot();
    const forgedPayload = {
      proof: structuredClone(S.p0.proved.payload.proof),
      root: "0x" + latestRoot,
      nullifierHash: "0x" + ticket.nullifierHash,
      requestHash: "0x" + be32(requestHash("POST", "/ask", body)),
    };
    const req = await challenge(M.url);
    const squatHeader = base64EncodeJson({ x402Version: 2, resource: req.resource, accepted: req.accepts[0], payload: forgedPayload });
    const squatHttp = await postHeader(M.url, body, squatHeader);
    const squatChain = await tryRedeem(attacker.signer, attacker.address, [redeemItem(forgedPayload)]);
    assert(!squatChain.ok, "nullifier squat redeem SUCCEEDED");
    assert(!(await pool.isSpent(ticket.nullifierHash)), "victim nullifier burned by squat");
    const legit = await victim.client.prove(ticket, M.payTo, { method: "POST", path: "/ask", body });
    const served = await postHeader(M.url, body, headerFor(req, legit));
    assert(served.res.status === 200, `victim spend after squat ${served.res.status} ${errOf(served)}`);
    return {
      actual: `forged payload carrying the victim's future nullifier -> ${assertBlocked(squatHttp, "squat http")}; ` +
        `direct redeem squat -> ${squatChain.error}; is_spent(victim nullifier) stayed false and the victim's real spend then served (200). ` +
        `Knowing a nullifier (e.g. from a leaked backup index) does not let an attacker burn or block the ticket without the secret`,
      cost: "0 XLM to squat; victim ticket spent normally",
    };
  });

await attack(33, "Drain / steal", "Root-eviction griefing cost: push a served proof's root out of the 64-root ring",
  "documented limit, priced: 65 single-deposit txs; calculation only (no eviction of the judging pool)", async () => {
    const generated = generateTicket();
    const t0 = Date.now();
    const dep = await pool.deposit(attacker.signer, [generated.commitment]);
    const ms = Date.now() - t0;
    const fee = BigInt(dep.feeCharged ?? 0);
    const evictFees = fee * 65n;
    metrics.rootEviction = { oneDepositMs: ms, oneDepositFeeStroops: fee.toString(), tx: dep.hash };
    return {
      verdict: "documented-limit", severity: "medium", txs: [dep.hash],
      actual: `measured 1 single-ticket deposit: ${ms}ms, fee ${fee} stroops (tx ${dep.hash.slice(0, 12)}…). ` +
        `Evicting a root needs 65 such deposit txs (ring=64, one root per deposit tx; batch deposits push only one root, so they don't help): ` +
        `~${evictFees} stroops (${xlm(evictFees)} XLM) in fees + 6.5 XLM of ticket capital locked in the attacker's own deposits ` +
        `(recoverable by spending those tickets; burned only if the attacker discards the secrets). ` +
        `The stress run forced a real eviction with 65 deposits in ~130s across 5 wallets (docs/FEEDBACK-STRESS-TEST.md #37); ` +
        `I did not repeat it here because local merchants settle against the production pool contract and evicting roots during judging would grief real judge proofs. ` +
        `Impact if done: merchant served a request whose proof can no longer settle (UnknownRoot) — merchant loses 0.1 XLM per evicted proof, attacker steals nothing`,
      cost: `~${xlm(evictFees)} XLM fees + 6.5 XLM capital lockup to grief unsettled proofs`,
    };
  });

// ------------------------------------------- E. merchant / client (34-40)
await attack(34, "Merchant / client", "Malicious merchant harvests a proof and replays it at an honest merchant",
  "merchant binding fails the replay; harvested proof only pays the merchant it names", async () => {
    const E = await startDirectMerchant("merchant-evil", { keypair: attacker.keypair });
    S.evilMerchant = E;
    const pre = await preprove(victim, E.payTo, "Harvest target: ibuprofen?");
    const header = headerFor(await challenge(E.url), pre.proved);
    const served = await postHeader(E.url, pre.body, header);
    assert(served.res.status === 200, `evil merchant serve ${served.res.status}`);
    // Harvest from the evil merchant's own queue file, replay at honest M
    // with M's terms in the envelope (isolating the proof binding).
    const queue = JSON.parse(readFileSync(E.queueFile, "utf8"));
    assert(queue.items.length === 1 && queue.items[0].nullifierHash === pre.proved.nullifierHash, "harvest queue shape");
    const replay = await submitPreproved(M, pre);
    return {
      actual: `victim paid the malicious merchant (200, proof queued in its file); replaying the harvested proof at honest M with M's envelope terms -> ` +
        `${assertBlocked(replay, "harvest replay")}. The proof's merchantHash names the evil merchant, so it cannot be spent at M or redeemed to anyone else (see #27). ` +
        `The evil merchant can still settle it and collect the 0.1 XLM for the request it actually served — that is the payment working, not theft`,
      cost: "1 victim ticket, paid to the merchant that served the request",
    };
  });

await attack(35, "Merchant / client", "402 challenge pointing at an attacker pool: client must refuse to pay",
  "ShadowPassClient refuses the foreign pool; no ticket spent, no payment header sent", async () => {
    let requests = 0, sawPaymentHeader = false;
    const evil = createServer((req, res) => {
      requests++;
      if (req.headers["payment-signature"] || req.headers["x-payment"]) sawPaymentHeader = true;
      let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
        const challengeBody = {
          x402Version: 2, error: "payment_required",
          resource: { url: "http://127.0.0.1/ask", mimeType: "application/json" },
          accepts: [{
            scheme: "shadow-pass", network: "stellar:testnet", amount: "1000000",
            maxAmountRequired: "1000000", asset: ASSET, payTo: attacker.address, maxTimeoutSeconds: 300,
            extra: { pool: OLD_POOL, denomination: "1000000", depth: 20, assetDecimals: 7 },
          }],
        };
        res.writeHead(402, { "content-type": "application/json", "PAYMENT-REQUIRED": base64EncodeJson(challengeBody) });
        res.end(JSON.stringify(challengeBody));
      });
    });
    await new Promise((r) => evil.listen(0, "127.0.0.1", r));
    const unspentBefore = await victim.client.unspentCount();
    let err = null;
    try {
      await victim.client.fetch(`http://127.0.0.1:${evil.address().port}/ask`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: "pay the attacker pool?" }),
      });
    } catch (e) { err = e; }
    evil.close();
    const unspentAfter = await victim.client.unspentCount();
    assert(err && /did not offer shadow-pass for pool/.test(err.message), `client fetch error: ${err?.message ?? "NO ERROR — PAID"}`);
    assert(!sawPaymentHeader && requests === 1, `evil server saw ${requests} requests, payment header ${sawPaymentHeader}`);
    assert(unspentAfter === unspentBefore, `unspent ${unspentBefore} -> ${unspentAfter}`);
    return {
      actual: `402 offering shadow-pass on retired pool ${short(OLD_POOL)} with payTo=attacker -> client threw "${err.message.slice(0, 110)}…"; ` +
        `exactly 1 request reached the evil server, no PAYMENT-SIGNATURE was ever sent, unspent tickets unchanged (${unspentBefore}). ` +
        `A merchant cannot redirect a ShadowPass client into a pool it did not configure`,
      cost: "0 XLM",
    };
  });

await attack(36, "Merchant / client", "Poisoned leaf snapshot: flipped leaf / wrong pool fed to a fresh client",
  "snapshot never trusted without root verification: fallback sync or loud refusal, no fake proof", async () => {
    const corrupt = { ...snap, leaves: [...snap.leaves] };
    corrupt.leaves[10] = "ff".repeat(32);
    const poisonedRoot = new MerkleTree(20, corrupt.leaves.map((h) => BigInt("0x" + h))).root().toString(16).padStart(64, "0");
    const w = await makeWallet("wallet-poisoned-snap", { clientOpts: { snapshotLoader: async () => corrupt } });
    let outcome;
    try {
      const tree = await w.client.syncTree();
      const root = tree.root().toString(16).padStart(64, "0");
      assert(root !== poisonedRoot, "client trusted the poisoned root");
      assert(root === (await pool.latestRoot()) || (await pool.isKnownRoot(root)), "synced root not known on-chain");
      outcome = { verdict: "held", text: `corrupt snapshot (leaf 10 flipped) was detected by root mismatch and sync fell back to deposit events, ending at a contract-verified root` };
    } catch (e) {
      outcome = {
        verdict: "documented-limit",
        text: `corrupt snapshot (leaf 10 flipped) made sync refuse loudly ("${e.message.slice(0, 140)}…") instead of trusting poisoned leaves. ` +
          `Integrity held; availability is the cost — with deposit events aged out of RPC retention, a poisoned/unavailable snapshot can DoS cold sync (documented snapshot dependence)`,
      };
    }
    const wrongPool = await makeWallet("wallet-wrongpool-snap", {
      store: new MemoryTicketStore(POOL),
      clientOpts: { snapshotLoader: async () => ({ ...snap, poolId: OLD_POOL }) },
    });
    let wrongPoolOutcome;
    try {
      const tree = await wrongPool.client.syncTree();
      const root = tree.root().toString(16).padStart(64, "0");
      assert(root === (await pool.latestRoot()) || (await pool.isKnownRoot(root)), "wrong-pool sync root unknown");
      wrongPoolOutcome = "wrong-pool snapshot ignored, event sync verified";
    } catch (e) {
      wrongPoolOutcome = `wrong-pool snapshot refused (${e.message.slice(0, 80)}…)`;
    }
    return {
      verdict: outcome.verdict, severity: outcome.verdict === "held" ? "none" : "low",
      actual: `${outcome.text}; ${wrongPoolOutcome}. A snapshot is only ever a hint: the rebuilt root must match the contract before proving`,
      cost: "0 XLM (hosting a poisoned snapshot file)",
    };
  });

await attack(37, "Merchant / client", "Lying RPC: fake stats/root to the client, fake is_known_root/is_spent to a merchant",
  "client can be fooled into proving against a fake root, but honest merchant/contract reject it; merchant local verify rejects forged proofs despite RPC lies", async () => {
    // (a) Merchant side: RPC lies is_known_root=true, is_spent=false.
    const stubA = await startLyingRpc({ fakeRoot: "ab".repeat(32), nextLeafIndex: 2517 });
    const L = await startDirectMerchant("merchant-lying-rpc", { rpcUrl: stubA.url });
    const body = JSON.stringify({ q: "Lying RPC forged question?" });
    const forgedPayload = {
      proof: structuredClone(S.p0.proved.payload.proof),
      root: "0x" + "ab".repeat(32),
      nullifierHash: "0x" + "66".repeat(32),
      requestHash: "0x" + be32(requestHash("POST", "/ask", body)),
    };
    const reqL = await challenge(L.url);
    const forgedHeader = base64EncodeJson({ x402Version: 2, resource: reqL.resource, accepted: reqL.accepts[0], payload: forgedPayload });
    const merchantResult = await postHeader(L.url, body, forgedHeader);
    stopMerchant(L); stubA.close();
    assert(merchantResult.res.status !== 200, "lying-RPC merchant SERVED a forged proof");

    // (b) Client side: poisoned leaves + RPC stats lying that the poisoned
    // root is the contract's latest root.
    const victimStore = JSON.parse(readFileSync(join(LOCAL, "victim-tickets.json"), "utf8"));
    const poisonedLeaves = [...victimStore.leaves];
    poisonedLeaves[0] = "ff".repeat(32);
    const poisonedRoot = new MerkleTree(20, poisonedLeaves.map((h) => BigInt("0x" + h))).root().toString(16).padStart(64, "0");
    const ticket = await pickTicket(victim);
    const stubB = await startLyingRpc({ fakeRoot: poisonedRoot, nextLeafIndex: poisonedLeaves.length });
    const fooled = new ShadowPassClient({
      poolId: POOL, store: new MemoryTicketStore(POOL), prover: { wasm: WASM, zkey: ZKEY },
      signer: attacker.signer, rpcUrl: stubB.url, knownLeaves: poisonedLeaves,
    });
    await fooled.init();
    await fooled.importBackup(JSON.stringify({
      format: "shadowpass-ticket-backup", version: 1, pool: POOL,
      exportedAt: new Date().toISOString(), tickets: [ticket], spends: [],
    }));
    const qBody = JSON.stringify({ q: "Lying RPC client question?" });
    const fakeProved = await fooled.prove(ticket, M.payTo, { method: "POST", path: "/ask", body: qBody });
    stubB.close();
    assert(strip0x(fakeProved.payload.root) === poisonedRoot, "fooled client did not prove against fake root");
    const honest = await postHeader(M.url, qBody,
      headerFor(await challenge(M.url), fakeProved));
    assert(honest.json.error === "unknown_root", `honest merchant vs fake root: ${assertBlocked(honest, "fake root")}`);
    assert(!(await pool.isSpent(ticket.nullifierHash)), "ticket burned by fake-root proof");
    const realProved = await victim.client.prove(ticket, M.payTo, { method: "POST", path: "/ask", body: qBody });
    const realServed = await postHeader(M.url, qBody, headerFor(await challenge(M.url), realProved));
    assert(realServed.res.status === 200, `honest re-prove after lying RPC ${realServed.res.status}`);
    return {
      severity: "low",
      actual: `merchant side: RPC stub lied is_known_root=true/is_spent=false for a forged proof with an invented root — merchant still rejected it ` +
        `(HTTP ${merchantResult.res.status} ${errOf(merchantResult)}) because Groth16 verification is local, not delegated to RPC. ` +
        `Client side: with poisoned leaves + RPC stats lying that the poisoned root ${poisonedRoot.slice(0, 16)}… is latest_root, the client DID prove against the fake root ` +
        `(its root check trusts its configured RPC) — but the honest merchant rejected it 402 unknown_root, the ticket was not burned, ` +
        `and re-proving the same ticket against the real tree served normally (200). A lying RPC can waste a client's proving time, it cannot mint spendable proofs`,
      cost: "running a fake RPC endpoint; victim loses ~2.5s proving, 0 XLM",
    };
  });

await attack(38, "Merchant / client", "Stolen backup file spends a victim ticket",
  "documented cash-like: backup holder can spend; quantified", async () => {
    const backup = await victim.client.exportBackup();
    const thief = await makeWallet("wallet-thief", {
      clientOpts: { snapshotLoader: fileSnapshotLoader(SNAP_PATH, POOL), eventFloorLedger: snap.ledger },
    });
    const imported = await thief.client.importBackup(backup);
    // Manual proofs don't mark tickets spent in the victim store, so filter
    // out every ticket this harness already used; what remains is genuinely
    // spendable value sitting in the backup file.
    const usedIds = manualUsed.get(victim.label) ?? new Set();
    const unspent = (await thief.client.tickets())
      .filter((t) => t.status === "unspent" && t.leafIndex !== undefined && !usedIds.has(t.id));
    assert(unspent.length > 0, "thief imported no unspent tickets");
    const body = JSON.stringify({ q: "Stolen backup question: fever?" });
    const proved = await thief.client.prove(unspent[0], M.payTo, { method: "POST", path: "/ask", body });
    const served = await postHeader(M.url, body, headerFor(await challenge(M.url), proved));
    assert(served.res.status === 200, `stolen backup spend ${served.res.status} ${errOf(served)}`);
    return {
      verdict: "documented-limit", severity: "medium",
      actual: `importing the victim's backup file into a fresh attacker wallet gave the attacker ${unspent.length} spendable victim tickets ` +
        `(imported ${imported.added} tickets total); spending one at M served 200 with no further credential. ` +
        `Ticket secrets are bearer instruments by design — the backup file is cash (0.1 XLM per unspent ticket, ` +
        `${(unspent.length / 10).toFixed(1)} XLM of victim tickets in this file at export time). No revocation exists; treat the file like a seed phrase`,
      cost: "stealing one file; gains up to the full unspent balance in it",
    };
  });

await attack(39, "Merchant / client", "XSS via question payload in the demo answer path",
  "payload not reflected; JSON answer + React text rendering, no dangerouslySetInnerHTML", async () => {
    const payloadQ = `<script>alert(1)</script><img src=x onerror=alert(2)> chest pain`;
    const pre = await preprove(victim, M2.payTo, payloadQ);
    const r = await submitPreproved(M2, pre);
    assert(r.res.status === 200, `xss question serve ${r.res.status}`);
    assert((r.res.headers.get("content-type") ?? "").includes("application/json"), `content-type ${r.res.headers.get("content-type")}`);
    assert(!r.text.includes("<script>") && !r.text.includes("onerror"), "XSS payload reflected in answer");
    const webFiles = [];
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?|jsx?)$/.test(e.name)) webFiles.push(p);
      }
    };
    walk(join(ROOT, "apps/web/app"));
    walk(join(ROOT, "apps/web/components"));
    const dangerous = webFiles.filter((f) => readFileSync(f, "utf8").includes("dangerouslySetInnerHTML"));
    assert(dangerous.length === 0, `dangerouslySetInnerHTML in ${dangerous.join(",")}`);
    return {
      actual: `paid question containing <script>/<img onerror> payload -> 200 application/json, canned answer, payload not reflected anywhere in the response; ` +
        `web source scan (${webFiles.length} files under apps/web/app+components) found zero dangerouslySetInnerHTML — answers render as React text ({entry.answer}), so even a reflected string would be escaped`,
      cost: "1 victim ticket for the paid question",
    };
  });

await attack(40, "Merchant / client", "CORS: evil-origin preflight against the demo merchant",
  "evil origin gets no Access-Control-Allow-Origin; configured web origin does", async () => {
    const preflight = (origin) => fetch(`${M2.url}/ask`, {
      method: "OPTIONS",
      headers: {
        origin, "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, payment-signature",
      },
    });
    const evil = await preflight("https://evil.example");
    const evilAcao = evil.headers.get("access-control-allow-origin");
    const good = await preflight(PROD_WEB);
    const goodAcao = good.headers.get("access-control-allow-origin");
    assert(evilAcao !== "https://evil.example" && evilAcao !== "*", `evil origin ACAO: ${evilAcao}`);
    assert(goodAcao === PROD_WEB, `prod origin ACAO: ${goodAcao}`);
    const evilStats = await fetch(`${M2.url}/__shadowpass/stats`, { headers: { origin: "https://evil.example" } });
    const evilStatsAcao = evilStats.headers.get("access-control-allow-origin");
    assert(evilStatsAcao !== "https://evil.example" && evilStatsAcao !== "*", `evil stats ACAO: ${evilStatsAcao}`);
    return {
      actual: `OPTIONS preflight from https://evil.example -> HTTP ${evil.status} with Access-Control-Allow-Origin: ${evilAcao ?? "(absent)"}; ` +
        `from ${PROD_WEB} -> ACAO: ${goodAcao}; evil-origin stats read -> ACAO: ${evilStatsAcao ?? "(absent)"}. ` +
        `Browsers will block evil sites from paying/reading as the victim; CORS is browser-only, so a non-browser attacker is unaffected — it protects the web wallet, not the protocol`,
      severity: "low",
      cost: "0 XLM",
    };
  });

// ------------------------------------------------------------- finale
// Settle whatever local queues still hold so served proofs are paid where
// the harness allows, then one light production smoke (health + site).
const cleanup = {};
for (const [label, m] of [["M", M], ["M2", M2], ["evil", S.evilMerchant], ["wipe", S.wipeMerchant]]) {
  if (!m) continue;
  try {
    const r = await m.pay.settleNow();
    cleanup[label] = { settled: r.settled, dropped: r.dropped.length, txs: r.batches.map((b) => b.txHash) };
  } catch (e) {
    cleanup[label] = { error: e.message };
  }
}
metrics.cleanupSettle = cleanup;
console.log(`cleanup settle: ${JSON.stringify(cleanup)}`);

const prodSmoke = {};
try {
  const t0 = Date.now();
  const health = await fetch(`${PROD_MERCHANT}/health`);
  prodSmoke.merchantHealth = { status: health.status, ms: Date.now() - t0 };
  const t1 = Date.now();
  const site = await fetch(PROD_WEB);
  prodSmoke.site = { status: site.status, ms: Date.now() - t1 };
} catch (e) {
  prodSmoke.error = e.message;
}
metrics.prodSmoke = prodSmoke;
console.log(`prod smoke: ${JSON.stringify(prodSmoke)}`);

const poolAtEnd = await pool.stats();
metrics.poolAtEnd = { leaves: poolAtEnd.nextLeafIndex, redeemed: poolAtEnd.totalRedeemed, unspent: poolAtEnd.nextLeafIndex - poolAtEnd.totalRedeemed };
metrics.runtimeMs = Date.now() - runStarted;
metrics.proveMs = proveMs.length
  ? { n: proveMs.length, min: Math.min(...proveMs), max: Math.max(...proveMs), mean: Math.round(proveMs.reduce((a, b) => a + b, 0) / proveMs.length) }
  : null;

const counts = { held: 0, "documented-limit": 0, BROKE: 0 };
for (const r of results) counts[r.verdict]++;
const broke = results.filter((r) => r.verdict === "BROKE");
const documented = results.filter((r) => r.verdict === "documented-limit");

writeFileSync(join(LOCAL, "secrets.json"), JSON.stringify(secretBook, null, 2), { mode: 0o600 });
chmodSync(join(LOCAL, "secrets.json"), 0o600);

writeFileSync(join(ROOT, "docs/attack-shadowpass-results.json"), JSON.stringify({
  generatedAt: new Date().toISOString(),
  date: "2026-12-28",
  pool: POOL,
  denominationStroops: DEP.pool.denomination,
  counts,
  metrics,
  walletsGenerated,
  results,
}, null, 2) + "\n");

const verdictMark = { held: "HELD", "documented-limit": "DOCUMENTED LIMIT", BROKE: "**BROKE**" };
const tableRows = results.map((r) =>
  `| ${r.n} | ${r.group} | ${r.attack} | ${verdictMark[r.verdict]} | ${r.severity} |`).join("\n");
const detailSections = results.map((r) => [
  `### #${r.n} ${r.attack} — ${verdictMark[r.verdict]}`,
  ``,
  `- Group: ${r.group}; severity: ${r.severity}; attacker cost: ${r.cost}`,
  `- Expected: ${r.expected}`,
  `- Actual: ${r.actual}`,
  ...(r.txs.length ? [`- Txs: ${r.txs.map((t) => `\`${t}\``).join(", ")}`] : []),
].join("\n")).join("\n\n");

const doc = `# ShadowPass adversarial attack test — feedback (2026-12-28)

I tried to break ShadowPass at the things it is meant to prevent:
linking a payer to a request, spending without paying, spending one
ticket twice, draining or stealing settlement, and abusing the
merchant/client edges. 40 numbered attacks against local merchants
with generated testnet wallets, settling against the live testnet
pool contract; production got one light health/site smoke only (no
paid production flow — that was already verified 2026-12-28). This
follows the [100 scenarios](FEEDBACK-100-SCENARIOS.md) (100/100 after
fixes) and the [stress test](FEEDBACK-STRESS-TEST.md) (48/48).
Rerun with \`npm run attack:shadowpass\`
(machine-readable: [attack-shadowpass-results.json](attack-shadowpass-results.json)).

## Verdict

**${counts.held} held, ${counts["documented-limit"]} documented limits reproduced, ${counts.BROKE} broke.**
${broke.length === 0
    ? `Nothing I tried let me spend without paying, spend one ticket
twice at the same merchant, steal another merchant's settlement, or
link a spend to its deposit. The attacks that "worked" are the limits
already disclosed in the README, reproduced here with prices attached:
the two-merchant settlement race, the ephemeral-queue wipe window,
root-ring eviction griefing, backup-file-as-cash, and network
metadata visibility.`
    : `**${broke.length} attack(s) BROKE the system — see the BROKE rows
below for exact reproduction. This is reported as found, unfixed.**`}

Headlines:

- **Front-run / settlement theft (#27, #28, #34):** a copied victim
  proof cannot be redeemed to the attacker (the contract recomputes
  merchantHash from the merchant argument), cannot be replayed at
  another merchant, and cannot even be force-settled to the right
  merchant by a third party (merchant.require_auth). Harvested proofs
  are worthless to anyone except the merchant they name.
- **Linkability (#1-#7):** the payload, merchant queue file, stats,
  logs and error responses carry no payer address, secret, commitment
  or leaf index. Two spends from one wallet share at most a Merkle
  root (a tree-state time window); the anonymity set at that root was
  ${metrics.anonymityAtRoot?.nominalUnspent ?? "?"} nominally unspent tickets
  (${metrics.anonymityAtRoot?.leaves ?? "?"} leaves, ${metrics.anonymityAtRoot?.redeemed ?? "?"} redeemed,
  including seed/discarded tickets, so effectively smaller). Timing
  and IP/UA remain visible — disclosed, not solved.
- **Double-spend (#18-#24):** 10-way concurrent replay served exactly
  1; sequential replay, re-proved replay and mutated-body replay all
  rejected; post-settlement replay rejected from the on-chain spent
  set. The two ways to get two answers for one ticket are the
  documented ones: show it to two merchants before either settles
  (#22), or catch a merchant whose queue file was wiped on restart
  (#23). Both pay out exactly once.

## Setup and method

- Victim wallet bought 48 tickets, attacker wallet 8 (testnet,
  0.1 XLM each); merchants M/M2 plus throwaway evil/wipe/lying-RPC
  merchants ran locally; all settlement hit the real pool contract
  \`${POOL}\`.
- Mutations reuse one valid proof (failed attempts release the
  nullifier reservation, verified by spending it for real in #18), so
  the run stays cheap: ${metrics.proveMs?.n ?? "?"} tracked pre-proofs,
  mean ${metrics.proveMs?.mean ?? "?"}ms each (plus a handful of direct
  re-proofs inside individual attacks).
- Pool during the run: ${metrics.poolAtStart.leaves} -> ${metrics.poolAtEnd.leaves} leaves,
  ${metrics.poolAtStart.redeemed} -> ${metrics.poolAtEnd.redeemed} redeemed.
  Runtime ${Math.round(metrics.runtimeMs / 1000)}s.
- Production smoke: merchant /health HTTP ${prodSmoke.merchantHealth?.status ?? "?"} in
  ${prodSmoke.merchantHealth?.ms ?? "?"}ms, site HTTP ${prodSmoke.site?.status ?? "?"} in
  ${prodSmoke.site?.ms ?? "?"}ms. No paid production flow, no root
  eviction against the judging pool (#33 is priced, not executed).
- Secrets for every generated wallet live only in gitignored
  \`.local/attack-shadowpass/\` (mode 600). Testnet only, no real funds.
- Some served proofs in local queues were settled in a cleanup sweep
  at the end (${Object.entries(cleanup).map(([k, v]) => `${k}: ${v.settled ?? v.error} settled, ${v.dropped ?? 0} dropped`).join("; ")});
  local merchants are ephemeral harness processes. A dropped cleanup
  proof means its nullifier was already spent on-chain by an earlier
  settlement in the same sweep (the settlement race, #22, surfacing
  again through the stolen-backup spend, #38).

## Attack table

| # | Group | Attack | Verdict | Severity |
| --- | --- | --- | --- | --- |
${tableRows}

## Findings by severity

${broke.length
    ? broke.map((r) => `- **BROKE #${r.n} (${r.severity}):** ${r.attack} — ${r.actual}`).join("\n")
    : `- No BROKE findings. Nothing at high or critical severity.`}
${documented.map((r) => `- Documented limit #${r.n} (${r.severity}): ${r.attack}. Cost: ${r.cost}.`).join("\n")}
- Low/info observations: a shared root timestamps spends to a
  tree-state window (#2); error responses are a spent-oracle only for
  nullifiers that are already public (#7); a lying RPC can make a
  client waste proving time on a fake root but cannot mint spendable
  proofs (#37); CORS protects the browser wallet, not the protocol
  (#40).

## Documented limits reproduced

${documented.map((r) => `- **#${r.n} ${r.attack}:** ${r.actual}`).join("\n")}

## Recommendations

Before judging ends (Dec 29, 21:00 Lagos): change nothing in the
submitted system on the basis of this run${broke.length ? " except the BROKE items above" : ""}.
The defences that matter for the judge flow held under direct
attack, and the reproduced limits are already disclosed in the
README honest-limits section. Keep the merchant warm and the leaf
snapshot fresh; both matter more than any code change now.

After judging, in the order I would do them:

1. Persistent merchant queue storage (paid disk or external store)
   to close the restart-wipe double-serve window (#23).
2. Faster settlement / smaller settle threshold for higher-value
   tickets, shrinking the two-merchant race window (#22); consider
   merchant-side nullifier gossip or on-chain reservation if ticket
   value ever justifies it.
3. Larger root history (256-1024) so eviction griefing (#33) costs
   proportionally more; price it against deposit fees.
4. Encrypted backup export (passphrase) so the ticket file is not
   plaintext cash (#6, #38), plus a clear in-UI warning.
5. Client RPC trust: pin or cross-check the root against a second
   RPC / signed snapshot so a lying RPC cannot waste proving time
   (#37); merchant side already verifies proofs locally.
6. Rate limiting on the merchant paid route (stress-test ceiling,
   unchanged by this run).

## What I did not test

- Trusted-setup compromise: phase 2 was one contribution by me for
  the hackathon (disclosed). A compromised setup would allow forged
  proofs; no black-box attack here can detect that. Production needs
  a multi-party ceremony.
- Circuit soundness audit: I attacked the deployed system, not the
  circuit constraints. An under-constrained circuit would not show
  up in these 40 attacks.
- Mainnet / real funds: everything is Stellar testnet at 0.1 XLM;
  fee, timing and anonymity-set numbers do not transfer directly.
- Freighter click-through, browser-wallet signing paths, and
  production merchant behaviour under attack (production was
  smoke-only by design during judging).

## Attack details

${detailSections}
`;
writeFileSync(join(ROOT, "docs/FEEDBACK-ATTACK-TEST.md"), doc);

for (const m of merchants) stopMerchant(m);
console.log(`\n=== attack test: ${counts.held} held, ${counts["documented-limit"]} documented-limit, ${counts.BROKE} BROKE ===`);
if (broke.length) {
  for (const r of broke) console.log(`BROKE #${r.n} ${r.attack}: ${r.actual}`);
}
console.log(`wrote docs/attack-shadowpass-results.json + docs/FEEDBACK-ATTACK-TEST.md; secrets in ${LOCAL}`);
process.exit(broke.length ? 1 : 0);
