//! Field encoding spec — must match packages/client/src/crypto.js exactly.
//! Shared vectors: test-vectors/encoding.json.
//!
//! merchantHash(address):
//!   payload = 32 raw bytes behind the strkey (G... ed25519 pubkey,
//!             C... contract id hash)
//!   hi = int(payload[0..16]), lo = int(payload[16..32])  (big-endian)
//!   merchantHash = Poseidon(Poseidon(hi, lo), 2)
//! requestHash is computed by the client/server (sha256-bound, domain 3);
//! the contract only receives it as a public input. Its Rust reference
//! implementation lives in the tests (sha2) and matches the same vectors.
use shadowpass_groth16::{field_from_u32, PoseidonHasher};
use soroban_sdk::{Address, BytesN, Env};

pub const DOMAIN_MERCHANT: u32 = 2;

fn chunks32(env: &Env, payload: &[u8; 32]) -> (BytesN<32>, BytesN<32>) {
    let mut hi = [0u8; 16];
    let mut lo = [0u8; 16];
    hi.copy_from_slice(&payload[..16]);
    lo.copy_from_slice(&payload[16..]);
    // 16-byte big-endian integer as a 32-byte field element.
    let mut hi32 = [0u8; 32];
    let mut lo32 = [0u8; 32];
    hi32[16..].copy_from_slice(&hi);
    lo32[16..].copy_from_slice(&lo);
    (BytesN::from_array(env, &hi32), BytesN::from_array(env, &lo32))
}

/// merchantHash recomputed from the merchant Address itself, so a proof
/// made for merchant A can never be redeemed by merchant B.
pub fn merchant_hash(env: &Env, merchant: &Address) -> Option<BytesN<32>> {
    let payload = merchant.to_payload()?;
    let bytes = match payload {
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(b) => b,
        soroban_sdk::address_payload::AddressPayload::ContractIdHash(b) => b,
    };
    let (hi, lo) = chunks32(env, &bytes.to_array());
    let mut hasher = PoseidonHasher::new(env);
    let inner = hasher.hash2(&hi, &lo);
    Some(hasher.hash2(&inner, &field_from_u32(env, DOMAIN_MERCHANT)))
}
