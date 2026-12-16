/**
 * ShadowPass field encoding + Poseidon helpers.
 *
 * This is the single JS implementation of the encoding spec. It must match
 * `contracts/pool/src/encoding.rs` and the `ticket_spend` circuit exactly;
 * shared vectors live in `test-vectors/encoding.json` and are asserted in
 * both the Rust tests and this package's tests.
 *
 *   - Field: BN254 scalar field Fr (modulus below). Field elements are
 *     encoded on the wire / on-chain as 32-byte big-endian hex.
 *   - Poseidon(x, y): t=3, circomlib parameters (same in circuit, JS, Rust).
 *   - Ticket: commitment = Poseidon(k, s); nullifierHash = Poseidon(k, 1).
 *   - merchantHash(address):
 *       payload = 32 raw bytes behind the strkey
 *                 (G... -> ed25519 public key, C... -> contract id hash)
 *       hi = int(payload[0..16]), lo = int(payload[16..32])  (big-endian)
 *       merchantHash = Poseidon(Poseidon(hi, lo), 2)   // 2 = merchant domain
 *   - requestHash(method, path, body):
 *       digest = sha256(utf8(UPPER(method)) || 0x0a || utf8(path) || 0x0a || body)
 *       hi/lo as above; requestHash = Poseidon(Poseidon(hi, lo), 3)
 *     `path` includes the query string when present (e.g. "/quote?symbol=XLM");
 *     `body` is the raw request body bytes (empty for GET).
 *   Domain constants (1=nullifier, 2=merchant, 3=request) keep the three
 *   Poseidon uses from ever colliding across contexts.
 *
 * Browser-compatible: no Node-only imports. sha256 comes from
 * `@stellar/stellar-sdk`'s `hash` (pure JS), randomness from WebCrypto.
 */
import { buildPoseidon } from "circomlibjs";
import { StrKey, hash } from "@stellar/stellar-sdk";

export const FR_MODULUS =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export const DOMAIN = { nullifier: 1n, merchant: 2n, request: 3n } as const;

type Poseidon2 = (a: bigint, b: bigint) => bigint;
let poseidonFn: Poseidon2 | null = null;

/** Initialise Poseidon (async WASM build in circomlibjs). Idempotent. */
export async function initPoseidon(): Promise<Poseidon2> {
  if (!poseidonFn) {
    const p = await buildPoseidon();
    poseidonFn = (a, b) => p.F.toObject(p([BigInt(a), BigInt(b)]));
  }
  return poseidonFn;
}

/** Poseidon(a, b) -> bigint. Call `initPoseidon()` first. */
export function poseidon2(a: bigint, b: bigint): bigint {
  if (!poseidonFn) throw new Error("call initPoseidon() first");
  return poseidonFn(a, b);
}

/** Field element -> 64-char big-endian hex (no 0x prefix). */
export const be32 = (x: bigint): string => BigInt(x).toString(16).padStart(64, "0");
/** 32-byte hex (with or without 0x) -> field element. */
export const fromBe32 = (hex: string): bigint => BigInt("0x" + hex.replace(/^0x/, ""));

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, "");
  if (clean.length % 2 !== 0) throw new Error(`odd-length hex string (${clean.length} chars)`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function chunks32(bytes: Uint8Array): [bigint, bigint] {
  if (bytes.length !== 32) throw new Error(`expected 32 bytes, got ${bytes.length}`);
  const hi = BigInt("0x" + bytesToHex(bytes.subarray(0, 16)));
  const lo = BigInt("0x" + bytesToHex(bytes.subarray(16, 32)));
  return [hi, lo];
}

/** Raw 32-byte payload behind a G... or C... strkey. */
export function addressPayload(address: string): Uint8Array {
  if (address.startsWith("G")) return StrKey.decodeEd25519PublicKey(address);
  if (address.startsWith("C")) return StrKey.decodeContract(address);
  throw new Error(`unsupported address type: ${address.slice(0, 1)}...`);
}

export function merchantHash(address: string): bigint {
  const [hi, lo] = chunks32(addressPayload(address));
  return poseidon2(poseidon2(hi, lo), DOMAIN.merchant);
}

export function requestHash(
  method: string,
  path: string,
  body: Uint8Array | string = new Uint8Array(0),
): bigint {
  const enc = new TextEncoder();
  const bodyBytes = typeof body === "string" ? enc.encode(body) : body;
  const head = enc.encode(`${method.toUpperCase()}\n${path}\n`);
  const preimage = new Uint8Array(head.length + bodyBytes.length);
  preimage.set(head, 0);
  preimage.set(bodyBytes, head.length);
  const digest = hash(preimage);
  const [hi, lo] = chunks32(new Uint8Array(digest));
  return poseidon2(poseidon2(hi, lo), DOMAIN.request);
}

export const commitmentOf = (k: bigint, s: bigint): bigint => poseidon2(k, s);
export const nullifierHashOf = (k: bigint): bigint => poseidon2(k, DOMAIN.nullifier);

/** Uniform random non-zero field element (WebCrypto; Node >= 19 and browsers). */
export function randomFieldElement(): bigint {
  const buf = new Uint8Array(32);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    const x = BigInt("0x" + bytesToHex(buf));
    if (x !== 0n && x < FR_MODULUS) return x;
  }
}

// --- Soroban encoding of snarkjs Groth16 artifacts ---
// G1 = be(x)||be(y); G2 = be(x_c1)||be(x_c0)||be(y_c1)||be(y_c0)
// (snarkjs emits G2 as [[x_c0,x_c1],[y_c0,y_c1]]; swap each pair).
export interface SnarkProof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
  protocol?: string;
  curve?: string;
}
export interface EncodedProof {
  a: string;
  b: string;
  c: string;
}
export interface SnarkVerificationKey {
  vk_alpha_1: string[];
  vk_beta_2: string[][];
  vk_gamma_2: string[][];
  vk_delta_2: string[][];
  IC: string[][];
  [key: string]: unknown;
}

const g1 = (p: string[]): string => be32(BigInt(p[0]!)) + be32(BigInt(p[1]!));
const g2 = (p: string[][]): string =>
  be32(BigInt(p[0]![1]!)) + be32(BigInt(p[0]![0]!)) + be32(BigInt(p[1]![1]!)) + be32(BigInt(p[1]![0]!));

export const encodeVk = (vk: SnarkVerificationKey) => ({
  alpha: g1(vk.vk_alpha_1),
  beta: g2(vk.vk_beta_2),
  gamma: g2(vk.vk_gamma_2),
  delta: g2(vk.vk_delta_2),
  ic: vk.IC.map(g1),
});

export const encodeProof = (proof: SnarkProof): EncodedProof => ({
  a: g1(proof.pi_a),
  b: g2(proof.pi_b),
  c: g1(proof.pi_c),
});

/** Stable hash of a proof for receipts/logs: sha256 of its Soroban encoding. */
export function proofHashOf(proof: SnarkProof): string {
  const enc = encodeProof(proof);
  return bytesToHex(new Uint8Array(hash(hexToBytes(enc.a + enc.b + enc.c))));
}
