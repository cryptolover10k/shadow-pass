// Seed the pool anonymity set: many deposits from many friendbot accounts.
// Seed ticket secrets are generated, deposited, and then DISCARDED — only
// commitments are recorded (.local/seed-commitments-<pool>.json, needed to sync
// the client tree). Seed tickets can never be spent; they exist so the
// testnet anonymity set isn't tiny. Disclosed in README/docs.
import { randomBytes } from "node:crypto";
import {
  identity, freshFundedKeypair, invoke, view, scAddress, scVec, scBytes,
  readJson, writeJson, explorerTx,
} from "./lib/stellar.mjs";
import { initPoseidon, commitmentOf, be32, FR_MODULUS } from "../packages/client/src/crypto.js";

const ACCOUNTS = Number(process.env.SEED_ACCOUNTS || 12);
const PER_ACCOUNT = Number(process.env.SEED_PER_ACCOUNT || 20);
const deployments = readJson("deployments/testnet.json", {});
if (!deployments.pool) throw new Error("deploy first: node scripts/deploy.mjs");
if (deployments.seed && !process.argv.includes("--force")) {
  console.log("already seeded:", JSON.stringify(deployments.seed));
  process.exit(0);
}
const pool = deployments.pool.contractId;
await initPoseidon();
const deployer = await identity("deployer");
const before = await view(deployer, pool, "stats");
console.log(`pool stats before seed: deposits=${before.total_deposits}`);

const randomField = () => {
  let x;
  do { x = BigInt("0x" + randomBytes(32).toString("hex")); } while (x >= FR_MODULUS || x === 0n);
  return x;
};

const commitmentsPath = `.local/seed-commitments-${pool}.json`;
const commitments = readJson(commitmentsPath, []);
const txHashes = [];
for (let a = 0; a < ACCOUNTS; a++) {
  const kp = await freshFundedKeypair();
  const leaves = [];
  for (let i = 0; i < PER_ACCOUNT; i++) {
    const k = randomField(), s = randomField(); // discarded after deposit
    leaves.push(be32(commitmentOf(k, s)));
  }
  const r = await invoke(kp, pool, "deposit", [
    scAddress(kp.publicKey()),
    scVec(leaves.map(scBytes)),
  ]);
  commitments.push(...leaves);
  txHashes.push(r.hash);
  console.log(`seed ${a + 1}/${ACCOUNTS}: ${kp.publicKey()} +${PER_ACCOUNT} tickets tx ${r.hash} fee ${r.feeCharged}`);
  writeJson(commitmentsPath, commitments);
}
const after = await view(deployer, pool, "stats");
console.log(`pool stats after seed: deposits=${after.total_deposits} redeemed=${after.total_redeemed}`);
deployments.seed = {
  accounts: ACCOUNTS,
  ticketsPerAccount: PER_ACCOUNT,
  tickets: ACCOUNTS * PER_ACCOUNT,
  txHashes,
  note: "Seed ticket secrets discarded after deposit; seed tickets are unspendable by design.",
  seededAt: new Date().toISOString(),
};
writeJson("deployments/testnet.json", deployments);
console.log(`seeded ${ACCOUNTS * PER_ACCOUNT} tickets; first tx ${explorerTx(txHashes[0])}`);
process.exit(0);
