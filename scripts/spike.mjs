// Phase 1 spike: local ptau (DISCLOSED, not production), Groth16 prove/verify,
// Poseidon vectors, Soroban-encoded proof vectors, proving-time measurements.
import * as snarkjs from "snarkjs";
import { buildPoseidon } from "circomlibjs";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { randomBytes } from "crypto";

const B = "circuits/build";
mkdirSync(B, { recursive: true });
mkdirSync("test-vectors", { recursive: true });
const poseidon = await buildPoseidon();
const F = poseidon.F;
const H = (a, b) => F.toString(poseidon([BigInt(a), BigInt(b)]));

// --- Poseidon test vectors (shared JS / Circom / Rust) ---
const vectors = [
  { inputs: ["1", "2"] },
  { inputs: ["0", "0"] },
  { inputs: ["12345", "67890"] },
  { inputs: ["12345", "1"] },
].map(v => ({ ...v, output: H(v.inputs[0], v.inputs[1]) }));
console.log("poseidon vectors:", JSON.stringify(vectors, null, 1));

// --- Trusted setup (local, spike only) ---
const ptau0 = `${B}/pot14_0.ptau`, ptau1 = `${B}/pot14_1.ptau`, ptauF = `${B}/pot14_final.ptau`;
if (!existsSync(ptauF)) {
  let t = Date.now();
  const curve = await snarkjs.curves.getCurveFromName("bn128");
  await snarkjs.powersOfTau.newAccumulator(curve, 14, ptau0);
  await curve.terminate();
  await snarkjs.powersOfTau.contribute(ptau0, ptau1, "shadowpass-spike-local", randomBytes(32).toString("hex"));
  await snarkjs.powersOfTau.preparePhase2(ptau1, ptauF);
  console.log(`ptau14 local generation: ${Date.now() - t} ms`);
}
async function setup(name) {
  const z0 = `${B}/${name}_0.zkey`, z1 = `${B}/${name}.zkey`;
  if (!existsSync(z1)) {
    await snarkjs.zKey.newZKey(`${B}/${name}.r1cs`, ptauF, z0);
    await snarkjs.zKey.contribute(z0, z1, "shadowpass-spike-local", randomBytes(32).toString("hex"));
  }
  const vk = await snarkjs.zKey.exportVerificationKey(z1);
  writeFileSync(`${B}/${name}_vk.json`, JSON.stringify(vk, null, 1));
  return { zkey: z1, vk };
}
const be32 = (x) => BigInt(x).toString(16).padStart(64, "0");
const g1 = (p) => be32(p[0]) + be32(p[1]);
// snarkjs G2: [[x_c0,x_c1],[y_c0,y_c1],[1,0]]; Soroban/Ethereum: be(c1)||be(c0) per coordinate
const g2 = (p) => be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);
const encode = (vk, proof, pub) => ({
  vk: { alpha: g1(vk.vk_alpha_1), beta: g2(vk.vk_beta_2), gamma: g2(vk.vk_gamma_2), delta: g2(vk.vk_delta_2), ic: vk.IC.map(g1) },
  proof: { a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c) },
  publicInputs: pub.map(be32),
});
async function prove(name, input, runs = 3) {
  const { zkey, vk } = await setup(name);
  const times = []; let proof, publicSignals;
  for (let i = 0; i < runs; i++) {
    const t = Date.now();
    ({ proof, publicSignals } = await snarkjs.groth16.fullProve(input, `${B}/${name}_js/${name}.wasm`, zkey));
    times.push(Date.now() - t);
  }
  const ok = await snarkjs.groth16.verify(vk, publicSignals, proof);
  console.log(`${name}: prove ms=${times.join(",")} verify=${ok} public=${publicSignals.join(",")}`);
  return { vk, proof, publicSignals, times, ok };
}

// --- Spike circuit ---
const k = "12345", s = "67890";
const commitment = H(k, s);
const spike = await prove("spike_preimage", { commitment, k, s });

// --- Full ticket_spend, depth 20, leaf index 0 in an otherwise-empty tree ---
const depth = 20;
const zeros = ["0"];
for (let i = 0; i < depth; i++) zeros.push(H(zeros[i], zeros[i]));
let cur = commitment;
for (let i = 0; i < depth; i++) cur = H(cur, zeros[i]);
const ticketInput = {
  root: cur, nullifierHash: H(k, "1"),
  merchantHash: H("123", "456"), requestHash: H("789", "1011"),
  k, s, pathElements: zeros.slice(0, depth), pathIndices: Array(depth).fill(0),
};
const ticket = await prove("ticket_spend", ticketInput);

writeFileSync("test-vectors/poseidon.json", JSON.stringify({ field: "BN254 scalar (Fr)", hash: "Poseidon t=3, circomlib parameters", vectors }, null, 1));
writeFileSync("test-vectors/spike-proof.json", JSON.stringify({
  note: "Deterministic spike test values (k=12345, s=67890) — not a real ticket. Hex is big-endian; G2 is be(c1)||be(c0) per coordinate (Ethereum/Soroban encoding).",
  commitment, ...encode(spike.vk, spike.proof, spike.publicSignals),
  snarkjs: { vk: spike.vk, proof: spike.proof, publicSignals: spike.publicSignals },
}, null, 1));
writeFileSync("test-vectors/timings.json", JSON.stringify({
  spike_preimage: { constraints: 243, proveMs: spike.times, verify: spike.ok },
  ticket_spend_depth20: { constraints: 5388, proveMs: ticket.times, verify: ticket.ok, publicSignals: ticket.publicSignals },
}, null, 1));
console.log("wrote test-vectors/{poseidon,spike-proof,timings}.json");
process.exit(0);
