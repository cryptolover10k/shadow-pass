// End-to-end on testnet: user deposits 100 tickets, proves ticket_spend
// in Node, merchant redeems 1 proof, double-spend is rejected, then a
// batch of 3 proofs settles in one transaction. Records hashes, fees and
// simulated instructions into deployments/testnet.json.
// Ticket secrets stay in .local/user-tickets.json (gitignored).
import * as snarkjs from "snarkjs";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  identity, invoke, view, scAddress, scVec, scBytes, scRedeemItem,
  nativeBalanceStroops, readJson, writeJson, explorerTx,
} from "./lib/stellar.mjs";
import {
  initPoseidon, commitmentOf, nullifierHashOf, merchantHash, requestHash,
  be32, encodeProof, FR_MODULUS,
} from "../packages/client/src/crypto.js";
import { MerkleTree } from "../packages/client/src/merkle.js";

const deployments = readJson("deployments/testnet.json", {});
if (!deployments.pool) throw new Error("deploy first");
const pool = deployments.pool.contractId;
await initPoseidon();
const user = await identity("user");
const merchant = await identity("merchant");
console.log(`user ${user.publicKey()}\nmerchant ${merchant.publicKey()}`);

const randomField = () => {
  let x;
  do { x = BigInt("0x" + randomBytes(32).toString("hex")); } while (x >= FR_MODULUS || x === 0n);
  return x;
};

// --- deposit 100 tickets ---
const statsBefore = await view(user, pool, "stats");
const startIndex = Number(statsBefore.next_leaf_index);
const tickets = Array.from({ length: 100 }, () => {
  const k = randomField(), s = randomField();
  return { k: k.toString(), s: s.toString(), commitment: be32(commitmentOf(k, s)) };
});
writeJson(".local/user-tickets.json", { startIndex, tickets });
// Pool caps deposits at 32 leaves/tx (instruction budget); chunk the buy.
const depTxs = [];
for (let i = 0; i < tickets.length; i += 32) {
  const chunk = tickets.slice(i, i + 32);
  const dep = await invoke(user, pool, "deposit", [
    scAddress(user.publicKey()),
    scVec(chunk.map((t) => scBytes(t.commitment))),
  ]);
  depTxs.push(dep);
  console.log(`deposit ${chunk.length} tickets tx ${dep.hash} fee ${dep.feeCharged} instructions ${dep.instructions}`);
}
const dep = depTxs[depTxs.length - 1];

// --- sync tree from recorded commitments, verify root vs contract ---
const seedCommitments = readJson(`.local/seed-commitments-${pool}.json`, []);
const allLeaves = [...seedCommitments, ...tickets.map((t) => t.commitment)].map(
  (h) => BigInt("0x" + h),
);
if (allLeaves.length !== startIndex + 100)
  throw new Error(`leaf count mismatch: local ${allLeaves.length}, expected ${startIndex + 100} (seed commitments missing?)`);
const tree = new MerkleTree(20, allLeaves);
const contractRoot = Buffer.from(await view(user, pool, "latest_root")).toString("hex");
const localRoot = be32(tree.root());
console.log(`root contract=${contractRoot}\n     local   =${localRoot} match=${contractRoot === localRoot}`);
if (contractRoot !== localRoot) throw new Error("tree root mismatch");

// --- prove + redeem helpers ---
const vk = JSON.parse(readFileSync("circuits/artifacts/verification_key.json", "utf8"));
async function prove(localIdx, req) {
  const t = tickets[localIdx];
  const leafIndex = startIndex + localIdx;
  const { pathElements, pathIndices, root } = tree.path(leafIndex);
  const input = {
    root: root.toString(),
    nullifierHash: nullifierHashOf(BigInt(t.k)).toString(),
    merchantHash: merchantHash(merchant.publicKey()).toString(),
    requestHash: requestHash(req.method, req.path, req.body).toString(),
    k: t.k, s: t.s,
    pathElements: pathElements.map(String),
    pathIndices,
  };
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    input, "circuits/artifacts/ticket_spend.wasm", "circuits/artifacts/ticket_spend.zkey",
  );
  const ok = await snarkjs.groth16.verify(vk, publicSignals, proof);
  const ms = Date.now() - t0;
  console.log(`prove leaf ${leafIndex}: ${ms}ms off-chain verify=${ok}`);
  if (!ok) throw new Error("proof failed off-chain");
  return {
    item: {
      proof: encodeProof(proof),
      root: be32(root),
      nullifierHash: be32(BigInt(input.nullifierHash)),
      requestHash: be32(BigInt(input.requestHash)),
    },
    proveMs: ms,
  };
}

const req = (q) => ({ method: "POST", path: "/ask", body: JSON.stringify({ q }) });

// --- redeem 1 ---
const balBefore = await nativeBalanceStroops(merchant.publicKey());
const p0 = await prove(0, req("Can I take ibuprofen with my blood pressure medication?"));
const r1 = await invoke(merchant, pool, "redeem_batch", [
  scAddress(merchant.publicKey()),
  scVec([scRedeemItem(p0.item)]),
]);
const balAfter1 = await nativeBalanceStroops(merchant.publicKey());
console.log(`redeem_batch(1) tx ${r1.hash} fee ${r1.feeCharged} instructions ${r1.instructions} paid ${r1.returnValue}`);
console.log(`merchant balance ${balBefore} -> ${balAfter1} stroops (delta ${balAfter1 - balBefore} = ${deployments.pool.denomination} ticket - fee)`);

// --- double-spend attempt (simulation) ---
const dbl = await invoke(merchant, pool, "redeem_batch", [
  scAddress(merchant.publicKey()),
  scVec([scRedeemItem(p0.item)]),
], { simulateOnly: true });
console.log(`double-spend simulation error: ${dbl.simulationError}`);

// --- redeem batch of 3 ---
const batch = [
  await prove(1, req("Is a home HIV test reliable?")),
  await prove(2, req("What helps with anxiety at night?")),
  await prove(3, req("When should I see a doctor about chest pain?")),
];
const r3 = await invoke(merchant, pool, "redeem_batch", [
  scAddress(merchant.publicKey()),
  scVec(batch.map((b) => scRedeemItem(b.item))),
]);
const balAfter3 = await nativeBalanceStroops(merchant.publicKey());
console.log(`redeem_batch(3) tx ${r3.hash} fee ${r3.feeCharged} instructions ${r3.instructions} paid ${r3.returnValue}`);
console.log(`merchant balance -> ${balAfter3} stroops (delta ${balAfter3 - balAfter1} = 300000 tickets - fee)`);

const statsAfter = await view(user, pool, "stats");
console.log(`stats: deposits=${statsAfter.total_deposits} redeemed=${statsAfter.total_redeemed}`);

deployments.e2e = {
  user: user.publicKey(),
  merchant: merchant.publicKey(),
  depositTickets: 100,
  depositTxs: depTxs.map((d) => d.hash),
  depositFeeStroopsTotal: depTxs.reduce((a, d) => a + BigInt(d.feeCharged), 0n).toString(),
  depositInstructionsMax: Math.max(...depTxs.map((d) => d.instructions)),
  redeem1Tx: r1.hash,
  redeem1FeeStroops: r1.feeCharged,
  redeem1Instructions: r1.instructions,
  redeem1ProveMs: p0.proveMs,
  doubleSpendSimulationError: dbl.simulationError,
  redeem3Tx: r3.hash,
  redeem3FeeStroops: r3.feeCharged,
  redeem3Instructions: r3.instructions,
  merchantBalanceBeforeStroops: balBefore.toString(),
  merchantBalanceAfterRedeem1Stroops: balAfter1.toString(),
  merchantBalanceAfterRedeem3Stroops: balAfter3.toString(),
  statsAfter: {
    totalDeposits: Number(statsAfter.total_deposits),
    totalRedeemed: Number(statsAfter.total_redeemed),
  },
  ranAt: new Date().toISOString(),
};
writeJson("deployments/testnet.json", deployments);
console.log(`deposit ${explorerTx(depTxs[0].hash)}\nredeem1 ${explorerTx(r1.hash)}\nredeem3 ${explorerTx(r3.hash)}`);
process.exit(0);
