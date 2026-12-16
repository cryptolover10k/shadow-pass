extern crate std;
use super::*;
use std::format;
use std::string::String;
use std::vec::Vec as StdVec;
use soroban_sdk::{vec, BytesN, Env, Vec};

fn hex_bytes<const N: usize>(env: &Env, hex: &str) -> BytesN<N> {
    let mut arr = [0u8; N];
    for i in 0..N {
        arr[i] = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap();
    }
    BytesN::from_array(env, &arr)
}
fn be32_hex(decimal: &str) -> String {
    // decimal string -> 64-char big-endian hex, via repeated division
    let mut digits: StdVec<u32> = decimal.chars().map(|c| c.to_digit(10).unwrap()).collect();
    let mut bytes = [0u8; 32];
    for i in (0..32).rev() {
        let mut rem = 0u32;
        for d in digits.iter_mut() {
            let cur = rem * 10 + *d;
            *d = cur / 256;
            rem = cur % 256;
        }
        bytes[i] = rem as u8;
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn load(path: &str) -> serde_json::Value {
    let full = format!("{}/../../{}", env!("CARGO_MANIFEST_DIR"), path);
    serde_json::from_str(&std::fs::read_to_string(full).unwrap()).unwrap()
}
fn setup(env: &Env) -> (SpikeVerifyClient<'_>, Proof, Vec<BytesN<32>>) {
    let v = load("test-vectors/spike-proof.json");
    let vk = VerificationKey {
        alpha: hex_bytes(env, v["vk"]["alpha"].as_str().unwrap()),
        beta: hex_bytes(env, v["vk"]["beta"].as_str().unwrap()),
        gamma: hex_bytes(env, v["vk"]["gamma"].as_str().unwrap()),
        delta: hex_bytes(env, v["vk"]["delta"].as_str().unwrap()),
        ic: Vec::from_iter(
            env,
            v["vk"]["ic"].as_array().unwrap().iter().map(|x| hex_bytes(env, x.as_str().unwrap())),
        ),
    };
    let id = env.register(SpikeVerify, (vk,));
    let client = SpikeVerifyClient::new(env, &id);
    let proof = Proof {
        a: hex_bytes(env, v["proof"]["a"].as_str().unwrap()),
        b: hex_bytes(env, v["proof"]["b"].as_str().unwrap()),
        c: hex_bytes(env, v["proof"]["c"].as_str().unwrap()),
    };
    let public = Vec::from_iter(
        env,
        v["publicInputs"].as_array().unwrap().iter().map(|x| hex_bytes(env, x.as_str().unwrap())),
    );
    (client, proof, public)
}

#[test]
fn valid_proof_verifies() {
    let env = Env::default();
    let (client, proof, public) = setup(&env);
    assert_eq!(client.verify(&proof, &public), true);
}

#[test]
fn tampered_public_input_fails() {
    let env = Env::default();
    let (client, proof, _public) = setup(&env);
    let wrong = vec![&env, hex_bytes::<32>(&env, &be32_hex("999"))];
    assert_eq!(client.verify(&proof, &wrong), false);
}

#[test]
fn out_of_field_public_input_rejected() {
    let env = Env::default();
    let (client, proof, _public) = setup(&env);
    let r = vec![&env, BytesN::from_array(&env, &FR_MODULUS)];
    assert_eq!(
        client.try_verify(&proof, &r),
        Err(Ok(Error::PublicInputOutOfField))
    );
}

#[test]
fn poseidon_matches_circomlibjs_vectors() {
    let env = Env::default();
    let (client, _proof, _public) = setup(&env);
    let v = load("test-vectors/poseidon.json");
    for vector in v["vectors"].as_array().unwrap() {
        let a = hex_bytes::<32>(&env, &be32_hex(vector["inputs"][0].as_str().unwrap()));
        let b = hex_bytes::<32>(&env, &be32_hex(vector["inputs"][1].as_str().unwrap()));
        let expected = hex_bytes::<32>(&env, &be32_hex(vector["output"].as_str().unwrap()));
        assert_eq!(client.poseidon2(&a, &b), expected, "vector {vector}");
    }
}
