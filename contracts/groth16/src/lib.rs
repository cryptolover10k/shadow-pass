#![no_std]
//! Groth16 verification over BN254 via the CAP-0074 host functions, plus
//! Poseidon(t=3, circomlib parameters) via CAP-0075 / `soroban-poseidon`.
//!
//! Encodings are Ethereum-compatible big-endian:
//!   G1 = be(x) || be(y)                                  (64 bytes)
//!   G2 = be(x_c1) || be(x_c0) || be(y_c1) || be(y_c0)    (128 bytes)
//!   Fr = be32, must be < r (BN254 scalar modulus)
//! snarkjs emits G2 as [[x_c0, x_c1], [y_c0, y_c1]], so each coordinate
//! pair is swapped when encoding (see packages/client/src/crypto.js).
use soroban_sdk::crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine};
use soroban_sdk::{contracttype, vec, Bytes, BytesN, Env, U256, Vec};

#[contracttype]
#[derive(Clone, Debug)]
pub struct VerificationKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    /// ic[0] is the constant term; ic[i+1] multiplies public input i.
    pub ic: Vec<BytesN<64>>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

/// BN254 scalar field modulus r, big-endian.
pub const FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
    0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00,
    0x00, 0x01,
];

pub fn is_field_element(x: &BytesN<32>) -> bool {
    x.to_array() < FR_MODULUS
}

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum VerifyError {
    InvalidPublicInputCount,
    PublicInputOutOfField,
}

/// Verify a Groth16 proof:
///   e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
/// where vk_x = ic[0] + sum_i public_inputs[i] * ic[i+1].
pub fn verify(
    env: &Env,
    vk: &VerificationKey,
    proof: &Proof,
    public_inputs: &Vec<BytesN<32>>,
) -> Result<bool, VerifyError> {
    if vk.ic.len() != public_inputs.len() + 1 {
        return Err(VerifyError::InvalidPublicInputCount);
    }
    let bn = env.crypto().bn254();
    let mut vk_x = Bn254G1Affine::from_bytes(vk.ic.get(0).unwrap());
    for (i, input) in public_inputs.iter().enumerate() {
        if !is_field_element(&input) {
            return Err(VerifyError::PublicInputOutOfField);
        }
        let scalar: Bn254Fr = u256_from_be32(env, &input).into();
        let term = bn.g1_mul(
            &Bn254G1Affine::from_bytes(vk.ic.get(i as u32 + 1).unwrap()),
            &scalar,
        );
        vk_x = bn.g1_add(&vk_x, &term);
    }
    let neg_a = -Bn254G1Affine::from_bytes(proof.a.clone());
    let g1s = vec![
        env,
        neg_a,
        Bn254G1Affine::from_bytes(vk.alpha.clone()),
        vk_x,
        Bn254G1Affine::from_bytes(proof.c.clone()),
    ];
    let g2s = vec![
        env,
        Bn254G2Affine::from_bytes(proof.b.clone()),
        Bn254G2Affine::from_bytes(vk.beta.clone()),
        Bn254G2Affine::from_bytes(vk.gamma.clone()),
        Bn254G2Affine::from_bytes(vk.delta.clone()),
    ];
    Ok(bn.pairing_check(g1s, g2s))
}

pub fn u256_from_be32(env: &Env, x: &BytesN<32>) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_slice(env, &x.to_array()))
}

pub fn be32_from_u256(x: &U256) -> BytesN<32> {
    x.to_be_bytes().try_into().unwrap()
}

/// Poseidon(a, b), t=3 circomlib parameters. Inputs must be field elements.
///
/// Cost note (measured on testnet): `soroban_poseidon::poseidon_hash`
/// constructs a fresh sponge per call, reloading all round constants
/// (204 U256 values) — ~2.16M instructions per hash. Reusing one
/// `PoseidonHasher` for many hashes amortises parameter loading; the
/// pool deposit path depends on this to fit the 100M instruction cap.
pub struct PoseidonHasher {
    env: Env,
    sponge: soroban_poseidon::PoseidonSponge<3, Bn254Fr>,
}

impl PoseidonHasher {
    pub fn new(env: &Env) -> Self {
        Self {
            env: env.clone(),
            sponge: soroban_poseidon::PoseidonSponge::<3, Bn254Fr>::new(env),
        }
    }

    pub fn hash2(&mut self, a: &BytesN<32>, b: &BytesN<32>) -> BytesN<32> {
        let inputs = vec![
            &self.env,
            u256_from_be32(&self.env, a),
            u256_from_be32(&self.env, b),
        ];
        be32_from_u256(&self.sponge.compute_hash(&inputs))
    }
}

/// One-shot Poseidon(a, b). Prefer `PoseidonHasher` when hashing repeatedly.
pub fn poseidon2(env: &Env, a: &BytesN<32>, b: &BytesN<32>) -> BytesN<32> {
    PoseidonHasher::new(env).hash2(a, b)
}

/// Field element from a small integer (domain constants 1/2/3).
pub fn field_from_u32(env: &Env, v: u32) -> BytesN<32> {
    be32_from_u256(&U256::from_u32(env, v))
}
