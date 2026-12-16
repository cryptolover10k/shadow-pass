// ShadowPass field encoding + Poseidon helpers (shared JS implementation).
//
// Encoding spec (must match contracts/pool/src/encoding.rs exactly;
// shared vectors in test-vectors/encoding.json):
//   - Field: BN254 scalar field Fr, modulus r below. Field elements are
//     encoded on the wire / on-chain as 32-byte big-endian.
//   - Poseidon(x, y): t=3, circomlib parameters (same in circuit, JS, Rust).
//   - Ticket: commitment = Poseidon(k, s); nullifierHash = Poseidon(k, 1).
//   - merchantHash(address):
//       payload = 32 raw bytes behind the strkey
//                 (G... -> ed25519 public key, C... -> contract id hash)
//       hi = int(payload[0..16]), lo = int(payload[16..32])  (big-endian)
//       merchantHash = Poseidon(Poseidon(hi, lo), 2)   // 2 = merchant domain
//   - requestHash(method, path, body):
//       digest = sha256(utf8(UPPER(method)) || 0x0a || utf8(path) || 0x0a || body)
//       hi/lo as above; requestHash = Poseidon(Poseidon(hi, lo), 3)
//     body is the raw request body bytes (empty for GET).
//   Domain constants (1=nullifier, 2=merchant, 3=request) keep the three
//   Poseidon uses from ever colliding across contexts.
import { buildPoseidon } from "circomlibjs";
import { StrKey } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";

export const FR_MODULUS =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export const DOMAIN = { nullifier: 1n, merchant: 2n, request: 3n };

let poseidonFn = null;
/** Initialise Poseidon (async WASM build in circomlibjs). Idempotent. */
export async function initPoseidon() {
  if (!poseidonFn) {
    const p = await buildPoseidon();
    poseidonFn = (a, b) => p.F.toObject(p([BigInt(a), BigInt(b)]));
  }
  return poseidonFn;
}
/** Poseidon(a, b) -> BigInt. Call initPoseidon() first. */
export function poseidon2(a, b) {
  if (!poseidonFn) throw new Error("call initPoseidon() first");
  return poseidonFn(a, b);
}

export const be32 = (x) => BigInt(x).toString(16).padStart(64, "0");
export const fromBe32 = (hex) => BigInt("0x" + hex.replace(/^0x/, ""));

function chunks32(bytes) {
  if (bytes.length !== 32) throw new Error(`expected 32 bytes, got ${bytes.length}`);
  const hi = BigInt("0x" + Buffer.from(bytes.subarray(0, 16)).toString("hex"));
  const lo = BigInt("0x" + Buffer.from(bytes.subarray(16, 32)).toString("hex"));
  return [hi, lo];
}

/** Raw 32-byte payload behind a G... or C... strkey. */
export function addressPayload(address) {
  if (address.startsWith("G")) return StrKey.decodeEd25519PublicKey(address);
  if (address.startsWith("C")) return StrKey.decodeContract(address);
  throw new Error(`unsupported address type: ${address.slice(0, 1)}...`);
}

export function merchantHash(address) {
  const [hi, lo] = chunks32(addressPayload(address));
  return poseidon2(poseidon2(hi, lo), DOMAIN.merchant);
}

export function requestHash(method, path, body = new Uint8Array(0)) {
  const bodyBytes = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  const digest = createHash("sha256")
    .update(Buffer.from(method.toUpperCase(), "utf8"))
    .update(Buffer.from([0x0a]))
    .update(Buffer.from(path, "utf8"))
    .update(Buffer.from([0x0a]))
    .update(bodyBytes)
    .digest();
  const [hi, lo] = chunks32(digest);
  return poseidon2(poseidon2(hi, lo), DOMAIN.request);
}

export const commitmentOf = (k, s) => poseidon2(k, s);
export const nullifierHashOf = (k) => poseidon2(k, DOMAIN.nullifier);

// --- Soroban encoding of snarkjs Groth16 artifacts ---
// G1 = be(x)||be(y); G2 = be(x_c1)||be(x_c0)||be(y_c1)||be(y_c0)
// (snarkjs emits G2 as [[x_c0,x_c1],[y_c0,y_c1]]; swap each pair).
const g1 = (p) => be32(p[0]) + be32(p[1]);
const g2 = (p) => be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);
export const encodeVk = (vk) => ({
  alpha: g1(vk.vk_alpha_1),
  beta: g2(vk.vk_beta_2),
  gamma: g2(vk.vk_gamma_2),
  delta: g2(vk.vk_delta_2),
  ic: vk.IC.map(g1),
});
export const encodeProof = (proof) => ({
  a: g1(proof.pi_a),
  b: g2(proof.pi_b),
  c: g1(proof.pi_c),
});
