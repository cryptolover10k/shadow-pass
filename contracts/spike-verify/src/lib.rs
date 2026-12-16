#![no_std]
//! Phase 1 spike verifier (kept as evidence): Groth16 over BN254 using the
//! CAP-0074 host functions, plus a Poseidon(t=3) cross-check entry point.
//! Verification logic now lives in the shared `shadowpass-groth16` crate,
//! also used by the pool contract.
use shadowpass_groth16::{poseidon2, verify as groth16_verify, VerifyError};
pub use shadowpass_groth16::{Proof, VerificationKey, FR_MODULUS};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, BytesN, Env, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    NotInitialized = 1,
    InvalidPublicInputCount = 2,
    PublicInputOutOfField = 3,
}

#[contracttype]
pub enum DataKey {
    Vk,
}

#[contract]
pub struct SpikeVerify;

#[contractimpl]
impl SpikeVerify {
    pub fn __constructor(env: Env, vk: VerificationKey) {
        env.storage().instance().set(&DataKey::Vk, &vk);
    }

    /// Verify a Groth16 proof against the stored VK.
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
        groth16_verify(&env, &vk, &proof, &public_inputs).map_err(|e| {
            match e {
                VerifyError::InvalidPublicInputCount => Error::InvalidPublicInputCount,
                VerifyError::PublicInputOutOfField => Error::PublicInputOutOfField,
            }
        })
    }

    /// Poseidon(a, b) with t=3 (circomlib parameters), be32 Fr in/out.
    pub fn poseidon2(env: Env, a: BytesN<32>, b: BytesN<32>) -> BytesN<32> {
        poseidon2(&env, &a, &b)
    }
}

#[cfg(test)]
mod test;
