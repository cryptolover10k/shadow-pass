// Trusted setup for ticket_spend (Groth16 / BN254).
//
// Phase 1: PUBLIC Powers of Tau — Hermez ceremony file
//   powersOfTau28_hez_final_14.ptau (54 contributions + beacon, power 14
//   = up to 16,384 constraints; ticket_spend has 5,388).
//   Downloaded from the URL in the iden3/snarkjs README
//   (https://circom.info/powersOfTau28_hez_final_14.ptau; the old Hermez
//   S3 URL now returns 403) and verified against the blake2b-512 hash
//   published in that README. `snarkjs powersoftau verify` also passes
//   (checked 2026-12-16, ~3.6 min on the build VM; not re-run here).
// Phase 2: one contribution by me (GovMind) for this hackathon.
//   DISCLOSED: production needs a proper multi-party ceremony.
//
// Outputs (circuits/artifacts/, committed so the demo is reproducible —
// proving key + wasm are public parameters, not secrets):
//   ticket_spend.zkey, ticket_spend.wasm,
//   verification_key.json (snarkjs), vk.soroban.json (hex for contract),
//   setup.json (provenance: URLs, hashes, dates)
// Re-running with existing artifacts is a no-op (a fresh phase-2
// contribution would change the VK and orphan the deployed pool).
// Pass --force to redo it anyway.
import * as snarkjs from "snarkjs";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { encodeVk } from "../packages/client/src/crypto.js";

const PTAU_URL = "https://circom.info/powersOfTau28_hez_final_14.ptau";
const PTAU_BLAKE2B512 =
  "eeefbcf7c3803b523c94112023c7ff89558f9b8e0cf5d6cdcba3ade60f168af4a181c9c21774b94fbae6c90411995f7d854d02ebd93fb66043dbb06f17a831c1";
const BUILD = "circuits/build";
const ART = "circuits/artifacts";
const PTAU = `${BUILD}/powersOfTau28_hez_final_14.ptau`;
mkdirSync(BUILD, { recursive: true });
mkdirSync(ART, { recursive: true });

if (existsSync(`${ART}/ticket_spend.zkey`) && !process.argv.includes("--force")) {
  console.log("artifacts exist; no-op (use --force to redo phase 2, changes VK)");
  process.exit(0);
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

// --- download + verify public ptau ---
if (!existsSync(PTAU) || statSync(PTAU).size < 1_000_000) {
  console.log(`downloading ${PTAU_URL}`);
  const res = await fetch(PTAU_URL);
  if (!res.ok) throw new Error(`ptau download failed: HTTP ${res.status}`);
  writeFileSync(PTAU, Buffer.from(await res.arrayBuffer()));
}
const ptauBytes = readFileSync(PTAU);
const blake = createHash("blake2b512").update(ptauBytes).digest("hex");
if (blake !== PTAU_BLAKE2B512)
  throw new Error(`ptau blake2b mismatch:\n got ${blake}\n exp ${PTAU_BLAKE2B512}`);
console.log(`ptau ok: ${ptauBytes.length} bytes, blake2b512 matches snarkjs README`);

// --- compile circuit ---
const circom = existsSync(`${homedir()}/.local/bin/circom`)
  ? `${homedir()}/.local/bin/circom`
  : "circom";
execFileSync(circom, ["circuits/ticket_spend.circom", "--r1cs", "--wasm", "-o", BUILD], {
  stdio: "inherit",
});

// --- phase 2 ---
const z0 = `${BUILD}/ticket_spend_0.zkey`;
await snarkjs.zKey.newZKey(`${BUILD}/ticket_spend.r1cs`, PTAU, z0);
await snarkjs.zKey.contribute(
  z0,
  `${ART}/ticket_spend.zkey`,
  "shadowpass-govmind-phase2-2026-12-16",
  randomBytes(64).toString("hex"),
);
const vk = await snarkjs.zKey.exportVerificationKey(`${ART}/ticket_spend.zkey`);
writeFileSync(`${ART}/verification_key.json`, JSON.stringify(vk, null, 1));
writeFileSync(`${ART}/vk.soroban.json`, JSON.stringify(encodeVk(vk), null, 1));
copyFileSync(`${BUILD}/ticket_spend_js/ticket_spend.wasm`, `${ART}/ticket_spend.wasm`);

const setup = {
  circuit: "ticket_spend (depth 20, 5388 constraints, 4 public inputs)",
  provingSystem: "Groth16 over BN254 (alt_bn128)",
  phase1: {
    source: "Hermez Powers of Tau ceremony, 54 contributions + beacon",
    file: "powersOfTau28_hez_final_14.ptau",
    url: PTAU_URL,
    bytes: ptauBytes.length,
    blake2b512: blake,
    blake2b512PublishedIn: "https://github.com/iden3/snarkjs (README, BN128 ptau table)",
    sha256: sha256(ptauBytes),
    powersoftauVerify: "passed 2026-12-16 (snarkjs powersOfTau.verify -> true)",
  },
  phase2: {
    contributions: ["shadowpass-govmind-phase2-2026-12-16 (one contribution, by me)"],
    disclosure:
      "Hackathon setup. Production would need a proper multi-party ceremony for phase 2.",
  },
  artifacts: {
    "ticket_spend.zkey": sha256(readFileSync(`${ART}/ticket_spend.zkey`)),
    "ticket_spend.wasm": sha256(readFileSync(`${ART}/ticket_spend.wasm`)),
    "verification_key.json": sha256(readFileSync(`${ART}/verification_key.json`)),
  },
  date: new Date().toISOString(),
};
writeFileSync(`${ART}/setup.json`, JSON.stringify(setup, null, 1));
console.log("wrote", ART, JSON.stringify(setup.artifacts, null, 1));
process.exit(0);
