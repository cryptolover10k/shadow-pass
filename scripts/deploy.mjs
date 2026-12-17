// Deploy the ShadowPass pool to Stellar testnet.
// Token: native XLM SAC, denomination from DENOMINATION_STROOPS
// (default 1_000_000 stroops = 0.1 XLM/ticket, raised 2026-12-17).
// (Testnet USDC needs Circle's manual reCAPTCHA faucet — no programmatic
// drip exists for Stellar. Swapping to USDC is constructor config only:
// token=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA,
// denomination in atomic units at 7 decimals. See docs/pool-report.md.)
import { Operation, Address, xdr, rpc, TransactionBuilder, BASE_FEE } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  server, identity, view, scAddress, scI128, scU32, scVk,
  XLM_SAC, DENOMINATION, readJson, writeJson, explorerTx, explorerContract,
  PASSPHRASE,
} from "./lib/stellar.mjs";
import { initPoseidon, merchantHash, be32 } from "../packages/client/src/crypto.js";

const WASM = "target/wasm32v1-none/release/shadowpass_pool.wasm";
const deployments = readJson("deployments/testnet.json", {});
if (deployments.pool && !process.argv.includes("--force")) {
  console.log("pool already deployed:", deployments.pool.contractId, "(--force to redeploy)");
  process.exit(0);
}

const deployer = await identity("deployer");
const wasm = readFileSync(WASM);
const wasmHash = createHash("sha256").update(wasm).digest("hex");
console.log(`wasm ${wasm.length} bytes sha256 ${wasmHash}`);

// Upload WASM (skip if already on-chain).
const codeKey = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") }),
);
const existing = await server.getLedgerEntries(codeKey);
let uploadTx = null;
if (existing.entries.length === 0) {
  const account = await server.getAccount(deployer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`upload sim: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(deployer);
  const sent = await server.sendTransaction(prepared);
  let got;
  for (let i = 0; i < 60; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== "NOT_FOUND") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (got.status !== "SUCCESS") throw new Error(`upload tx ${sent.hash} ${got.status}`);
  uploadTx = sent.hash;
  console.log(`wasm uploaded: ${explorerTx(uploadTx)} fee ${got.resultXdr.toXdrObject().feeCharged} stroops`);
} else {
  console.log("wasm already on-chain, skipping upload");
}

// Create pool contract with constructor args.
const vk = JSON.parse(readFileSync("circuits/artifacts/vk.soroban.json", "utf8"));
const account = await server.getAccount(deployer.publicKey());
const salt = randomBytes(32);
const createTx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
  .addOperation(
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: Buffer.from(wasmHash, "hex"),
      salt,
      constructorArgs: [
        scAddress(deployer.publicKey()),
        scAddress(XLM_SAC),
        scI128(DENOMINATION),
        scVk(vk),
        scU32(20),
      ],
    }),
  )
  .setTimeout(120)
  .build();
const sim = await server.simulateTransaction(createTx);
if (rpc.Api.isSimulationError(sim)) throw new Error(`create sim: ${sim.error}`);
const prepared = rpc.assembleTransaction(createTx, sim).build();
prepared.sign(deployer);
const sent = await server.sendTransaction(prepared);
let got;
for (let i = 0; i < 60; i++) {
  got = await server.getTransaction(sent.hash);
  if (got.status !== "NOT_FOUND") break;
  await new Promise((r) => setTimeout(r, 1000));
}
if (got.status !== "SUCCESS") throw new Error(`create tx ${sent.hash} ${got.status}`);
const contractId = Address.fromScVal(got.returnValue).toString();
console.log(`pool deployed: ${contractId}`);
console.log(`  ${explorerContract(contractId)}`);
console.log(`  deploy tx ${explorerTx(sent.hash)} fee ${got.resultXdr.toXdrObject().feeCharged} stroops`);

// Sanity reads + merchantHash cross-check JS vs contract.
const stats = await view(deployer, contractId, "stats");
console.log("stats:", JSON.stringify(stats, (k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : typeof v === "bigint" ? v.toString() : v)));
await initPoseidon();
const onChain = await view(deployer, contractId, "merchant_hash", [scAddress(deployer.publicKey())]);
const onChainHex = Buffer.from(onChain).toString("hex");
const jsHex = be32(merchantHash(deployer.publicKey()));
console.log(`merchant_hash contract=${onChainHex}\n                js      =${jsHex} match=${onChainHex === jsHex}`);
if (onChainHex !== jsHex) throw new Error("merchantHash mismatch JS vs contract");

// Preserve the previous pool (and its seed/e2e evidence) as dated history.
if (deployments.pool && deployments.pool.contractId !== contractId) {
  deployments.previousPools = [
    ...(deployments.previousPools ?? []),
    {
      pool: deployments.pool,
      ...(deployments.seed ? { seed: deployments.seed } : {}),
      ...(deployments.e2e ? { e2e: deployments.e2e } : {}),
      retiredAt: new Date().toISOString(),
      note: "Previous pool; tickets in it are not accepted by the current merchant. Testnet only.",
    },
  ];
}
deployments.pool = {
  contractId,
  wasmHash,
  token: XLM_SAC,
  tokenSymbol: "XLM (native SAC, testnet)",
  denomination: DENOMINATION.toString(),
  denominationNote: `${DENOMINATION} stroops = ${Number(DENOMINATION) / 1e7} XLM per ticket`,
  depth: 20,
  admin: deployer.publicKey(),
  uploadTx,
  deployTx: sent.hash,
  deployedAt: new Date().toISOString(),
};
delete deployments.seed;
delete deployments.e2e;
// history.sdkE2e/normalTrail/currentPoolEvidence describe the previous
// pool after a redeploy; keep them until replaced (normal-trail and
// evidence:current-pool are re-run after a denomination change).
writeJson("deployments/testnet.json", deployments);
console.log("wrote deployments/testnet.json");
process.exit(0);
