// Testnet helpers for deploy/seed/e2e scripts. Secrets live only in
// .local/identities.json (gitignored, mode 600) and are never logged.
import {
  Keypair, Networks, TransactionBuilder, Operation, Contract, Address,
  rpc, xdr, nativeToScVal, scValToNative, BASE_FEE,
} from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";

export const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
// Native XLM SAC on testnet (derived: stellar contract id asset --asset native --network testnet)
export const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
// Circle testnet USDC SAC (issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5).
// Not used yet: Circle's faucet is manual/reCAPTCHA-only, no programmatic drip for Stellar.
export const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
// Ticket denomination in stroops. Default is the current pool: 0.1 XLM
// (raised from 0.01 XLM on 2026-12-17). Override for a redeploy with
// DENOMINATION_STROOPS=<stroops>.
export const DENOMINATION = BigInt(process.env.DENOMINATION_STROOPS || "1000000");

const LOCAL = ".local";
mkdirSync(LOCAL, { recursive: true });

export async function friendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${publicKey}`);
  if (!res.ok && res.status !== 400) throw new Error(`friendbot ${res.status} for ${publicKey}`);
  return res.status;
}

export async function identity(name) {
  const path = `${LOCAL}/identities.json`;
  const all = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (!all[name]) {
    const kp = Keypair.random();
    all[name] = { public: kp.publicKey(), secret: kp.secret() };
    writeFileSync(path, JSON.stringify(all, null, 1), { mode: 0o600 });
    chmodSync(path, 0o600);
    await friendbot(kp.publicKey());
    console.log(`identity ${name}: ${kp.publicKey()} (friendbot funded)`);
  }
  return Keypair.fromSecret(all[name].secret);
}

export async function freshFundedKeypair() {
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  return kp;
}

// --- ScVal helpers ---
export const scAddress = (a) => new Address(a).toScVal();
export const scI128 = (v) => nativeToScVal(BigInt(v), { type: "i128" });
export const scU32 = (v) => nativeToScVal(v, { type: "u32" });
export const scBytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
export const scVec = (items) => xdr.ScVal.scvVec(items);
export const scStruct = (obj) =>
  xdr.ScVal.scvMap(
    Object.keys(obj)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: obj[k] })),
  );
export const scVk = (vk) =>
  scStruct({
    alpha: scBytes(vk.alpha),
    beta: scBytes(vk.beta),
    gamma: scBytes(vk.gamma),
    delta: scBytes(vk.delta),
    ic: scVec(vk.ic.map(scBytes)),
  });
export const scProof = (p) => scStruct({ a: scBytes(p.a), b: scBytes(p.b), c: scBytes(p.c) });
export const scRedeemItem = (it) =>
  scStruct({
    proof: scProof(it.proof),
    root: scBytes(it.root),
    nullifier_hash: scBytes(it.nullifierHash),
    request_hash: scBytes(it.requestHash),
  });

async function buildTx(sourceKp, operations) {
  const account = await server.getAccount(sourceKp.publicKey());
  let builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  });
  for (const op of operations) builder = builder.addOperation(op);
  return builder.setTimeout(120).build();
}

/**
 * Simulate, assemble, sign, send, poll.
 * Returns { hash, returnValue (native), feeCharged (stroops, string),
 *           instructions (simulated), ledger }
 * With simulateOnly, returns { simulation } and does not submit.
 */
export async function invoke(sourceKp, contractId, method, args, { simulateOnly = false } = {}) {
  const contract = new Contract(contractId);
  const tx = await buildTx(sourceKp, [contract.call(method, ...args)]);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    if (simulateOnly) return { simulationError: sim.error, simulation: sim };
    throw new Error(`simulation failed for ${method}: ${sim.error}`);
  }
  const instructions = sim.transactionData
    ? sim.transactionData.build().toXdrObject().resources.instructions
    : sim.cost?.cpuInsns;
  if (simulateOnly)
    return {
      returnValue: sim.result?.retval ? scValToNative(sim.result.retval) : null,
      instructions,
      simulation: sim,
    };
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(sourceKp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent)}`);
  let got;
  for (let i = 0; i < 60; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== "NOT_FOUND") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (got.status !== "SUCCESS")
    throw new Error(`tx ${sent.hash} status ${got.status}: ${got.resultXdr?.toXDR("base64")}`);
  return {
    hash: sent.hash,
    ledger: got.ledger,
    feeCharged: got.resultXdr?.toXdrObject?.().feeCharged?.toString(),
    instructions,
    returnValue: got.returnValue ? scValToNative(got.returnValue) : null,
  };
}

/** Read-only contract call via simulation (any funded source). */
export async function view(sourceKp, contractId, method, args = []) {
  const r = await invoke(sourceKp, contractId, method, args, { simulateOnly: true });
  if (r.simulationError) throw new Error(`view ${method}: ${r.simulationError}`);
  return r.returnValue;
}

export async function nativeBalanceStroops(publicKey) {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${publicKey}`);
  if (!res.ok) throw new Error(`horizon ${res.status} for ${publicKey}`);
  const j = await res.json();
  const native = j.balances.find((b) => b.asset_type === "native");
  return BigInt(Math.round(parseFloat(native.balance) * 1e7));
}

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
}
export function writeJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 1) + "\n");
}
export const explorerTx = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const explorerContract = (id) => `https://stellar.expert/explorer/testnet/contract/${id}`;
