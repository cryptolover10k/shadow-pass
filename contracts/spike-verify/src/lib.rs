#![no_std]
//! Spike verifier: Groth16 over BN254 using the CAP-0074 host functions,
//! plus a Poseidon(t=3) cross-check entry point (CAP-0075 via soroban-poseidon).
//! Encodings are Ethereum-compatible big-endian: G1 = be(x)||be(y) (64B),
//! G2 = be(x_c1)||be(x_c0)||be(y_c1)||be(y_c0) (128B), Fr = be32.
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, vec, Bytes, BytesN, Env, U256, Vec,
};
use soroban_sdk::crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    NotInitialized = 1,
    InvalidPublicInputCount = 2,
    PublicInputOutOfField = 3,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct VerificationKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    pub ic: Vec<BytesN<64>>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
pub enum DataKey {
    Vk,
}

// BN254 scalar field modulus r, big-endian.
const FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
    0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00,
    0x00, 0x01,
];

#[contract]
pub struct SpikeVerify;

#[contractimpl]
impl SpikeVerify {
    pub fn __constructor(env: Env, vk: VerificationKey) {
        env.storage().instance().set(&DataKey::Vk, &vk);
    }

    /// Verify a Groth16 proof against the stored VK.
    /// Checks e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
    /// where vk_x = ic[0] + sum_i public_inputs[i] * ic[i+1].
    pub fn verify(
        env: Env,
        proof: Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<bool, Error> {
        let vk: VerificationKey = env
            .storage()
            .instance()
            .get(&DataKey::Vk)
            .ok_or(Error::NotInitialized)?;
        if vk.ic.len() != public_inputs.len() + 1 {
            return Err(Error::InvalidPublicInputCount);
        }
        let bn = env.crypto().bn254();
        let mut vk_x = Bn254G1Affine::from_bytes(vk.ic.get(0).unwrap());
        for (i, input) in public_inputs.iter().enumerate() {
            if input.to_array() >= FR_MODULUS {
                return Err(Error::PublicInputOutOfField);
            }
            let scalar: Bn254Fr =
                U256::from_be_bytes(&env, &Bytes::from_slice(&env, &input.to_array())).into();
            let term = bn.g1_mul(
                &Bn254G1Affine::from_bytes(vk.ic.get(i as u32 + 1).unwrap()),
                &scalar,
            );
            vk_x = bn.g1_add(&vk_x, &term);
        }
        let neg_a = -Bn254G1Affine::from_bytes(proof.a);
        let g1s = vec![
            &env,
            neg_a,
            Bn254G1Affine::from_bytes(vk.alpha),
            vk_x,
            Bn254G1Affine::from_bytes(proof.c),
        ];
        let g2s = vec![
            &env,
            Bn254G2Affine::from_bytes(proof.b),
            Bn254G2Affine::from_bytes(vk.beta),
            Bn254G2Affine::from_bytes(vk.gamma),
            Bn254G2Affine::from_bytes(vk.delta),
        ];
        Ok(bn.pairing_check(g1s, g2s))
    }

    /// Poseidon(a, b) with t=3 (circomlib parameters), inputs/output as be32 Fr.
    pub fn poseidon2(env: Env, a: BytesN<32>, b: BytesN<32>) -> BytesN<32> {
        let inputs = vec![
            &env,
            U256::from_be_bytes(&env, &Bytes::from_slice(&env, &a.to_array())),
            U256::from_be_bytes(&env, &Bytes::from_slice(&env, &b.to_array())),
        ];
        let hash = soroban_poseidon::poseidon_hash::<3, Bn254Fr>(&env, &inputs);
        hash.to_be_bytes().try_into().unwrap()
    }
}

#[cfg(test)]
mod test;
