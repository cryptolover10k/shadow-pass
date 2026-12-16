extern crate std;
use super::*;
use shadowpass_groth16::{Proof, VerificationKey};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{token, vec, Address, BytesN, Env, Vec};

const FIXTURES: &str = include_str!("../tests/fixtures.json");
const DENOM: i128 = 100_000;

fn fx() -> serde_json::Value {
    serde_json::from_str(FIXTURES).unwrap()
}
fn hex_bytes<const N: usize>(env: &Env, hex: &str) -> BytesN<N> {
    BytesN::from_array(env, &hex::decode(hex).unwrap().try_into().unwrap())
}
fn addr(env: &Env, s: &str) -> Address {
    Address::from_str(env, s)
}
fn vk(env: &Env, v: &serde_json::Value) -> VerificationKey {
    VerificationKey {
        alpha: hex_bytes(env, v["vk"]["alpha"].as_str().unwrap()),
        beta: hex_bytes(env, v["vk"]["beta"].as_str().unwrap()),
        gamma: hex_bytes(env, v["vk"]["gamma"].as_str().unwrap()),
        delta: hex_bytes(env, v["vk"]["delta"].as_str().unwrap()),
        ic: Vec::from_iter(
            env,
            v["vk"]["ic"].as_array().unwrap().iter().map(|x| hex_bytes(env, x.as_str().unwrap())),
        ),
    }
}
fn item(env: &Env, p: &serde_json::Value) -> RedeemItem {
    RedeemItem {
        proof: Proof {
            a: hex_bytes(env, p["proof"]["a"].as_str().unwrap()),
            b: hex_bytes(env, p["proof"]["b"].as_str().unwrap()),
            c: hex_bytes(env, p["proof"]["c"].as_str().unwrap()),
        },
        root: hex_bytes(env, p["root"].as_str().unwrap()),
        nullifier_hash: hex_bytes(env, p["nullifierHash"].as_str().unwrap()),
        request_hash: hex_bytes(env, p["requestHash"].as_str().unwrap()),
    }
}
fn commitments(env: &Env, v: &serde_json::Value, range: std::ops::Range<usize>) -> Vec<BytesN<32>> {
    Vec::from_iter(
        env,
        v["commitments"].as_array().unwrap()[range]
            .iter()
            .map(|x| hex_bytes(env, x.as_str().unwrap())),
    )
}

struct Setup {
    env: Env,
    pool: PoolClient<'static>,
    token: token::Client<'static>,
    user: Address,
    merchant_a: Address,
    merchant_b: Address,
}

fn setup() -> Setup {
    let v = fx();
    let env = Env::default();
    env.mock_all_auths();
    env.budget().reset_unlimited();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    let user = addr(&env, v["accounts"]["user"].as_str().unwrap());
    let merchant_a = addr(&env, v["accounts"]["merchantA"].as_str().unwrap());
    let merchant_b = addr(&env, v["accounts"]["merchantB"].as_str().unwrap());
    token::StellarAssetClient::new(&env, &token_addr).mint(&user, &10_000_000);
    let pool_id = env.register(Pool, (admin, token_addr.clone(), DENOM, vk(&env, &v), 20u32));
    let pool = PoolClient::new(&env, &pool_id);
    let token = token::Client::new(&env, &token_addr);
    Setup { env, pool, token, user, merchant_a, merchant_b }
}

fn deposit8(s: &Setup) {
    let v = fx();
    s.pool.deposit(&s.user, &commitments(&s.env, &v, 0..8));
}

#[test]
fn deposit_root_matches_js_tree() {
    let v = fx();
    let s = setup();
    assert_eq!(
        s.pool.latest_root(),
        hex_bytes::<32>(&s.env, v["rootsAfterLeaves"]["0"].as_str().unwrap())
    );
    let r3 = s.pool.deposit(&s.user, &commitments(&s.env, &v, 0..3));
    assert_eq!(r3, hex_bytes::<32>(&s.env, v["rootsAfterLeaves"]["3"].as_str().unwrap()));
    let r8 = s.pool.deposit(&s.user, &commitments(&s.env, &v, 3..8));
    assert_eq!(r8, hex_bytes::<32>(&s.env, v["rootsAfterLeaves"]["8"].as_str().unwrap()));
    assert!(s.pool.is_known_root(&r3));
    assert!(s.pool.is_known_root(&r8));
    let stats = s.pool.stats();
    assert_eq!(stats.total_deposits, 8);
    assert_eq!(stats.total_redeemed, 0);
    assert_eq!(s.token.balance(&s.pool.address), 8 * DENOM);
    assert_eq!(s.token.balance(&s.user), 10_000_000 - 8 * DENOM);
}

#[test]
fn deposit_single_leaves_match_js_roots() {
    let v = fx();
    let s = setup();
    for i in 0..5 {
        let r = s.pool.deposit(&s.user, &commitments(&s.env, &v, i..i + 1));
        if let Some(expected) = v["rootsAfterLeaves"].get(std::format!("{}", i + 1)) {
            assert_eq!(r, hex_bytes::<32>(&s.env, expected.as_str().unwrap()), "after {} leaves", i + 1);
        }
    }
}

#[test]
fn valid_redeem_pays_merchant() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let paid = s.pool.redeem_batch(&s.merchant_a, &vec![&s.env, item(&s.env, &v["proofs"]["p0"])]);
    assert_eq!(paid, DENOM);
    assert_eq!(s.token.balance(&s.merchant_a), DENOM);
    assert_eq!(s.token.balance(&s.pool.address), 7 * DENOM);
    assert!(s.pool.is_spent(&hex_bytes::<32>(
        &s.env,
        v["proofs"]["p0"]["nullifierHash"].as_str().unwrap()
    )));
    assert_eq!(s.pool.stats().total_redeemed, 1);
}

#[test]
fn batch_of_three_redeems() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let items = vec![
        &s.env,
        item(&s.env, &v["proofs"]["p0"]),
        item(&s.env, &v["proofs"]["p1"]),
        item(&s.env, &v["proofs"]["p2"]),
    ];
    assert_eq!(s.pool.redeem_batch(&s.merchant_a, &items), 3 * DENOM);
    assert_eq!(s.token.balance(&s.merchant_a), 3 * DENOM);
}

#[test]
fn double_spend_nullifier_fails() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let it = item(&s.env, &v["proofs"]["p0"]);
    s.pool.redeem_batch(&s.merchant_a, &vec![&s.env, it.clone()]);
    let res = s.pool.try_redeem_batch(&s.merchant_a, &vec![&s.env, it]);
    assert_eq!(res, Err(Ok(Error::NullifierAlreadySpent)));
    assert_eq!(s.token.balance(&s.merchant_a), DENOM);
}

#[test]
fn proof_for_merchant_a_rejected_for_b() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let res = s
        .pool
        .try_redeem_batch(&s.merchant_b, &vec![&s.env, item(&s.env, &v["proofs"]["p0"])]);
    assert_eq!(res, Err(Ok(Error::InvalidProof)));
    let paid = s
        .pool
        .redeem_batch(&s.merchant_b, &vec![&s.env, item(&s.env, &v["proofs"]["p3merchantB"])]);
    assert_eq!(paid, DENOM);
}

#[test]
fn wrong_request_hash_fails() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let mut it = item(&s.env, &v["proofs"]["p0"]);
    it.request_hash = hex_bytes(&s.env, v["proofs"]["p1"]["requestHash"].as_str().unwrap());
    let res = s.pool.try_redeem_batch(&s.merchant_a, &vec![&s.env, it]);
    assert_eq!(res, Err(Ok(Error::InvalidProof)));
}

#[test]
fn unknown_root_fails() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let mut it = item(&s.env, &v["proofs"]["p0"]);
    it.root = BytesN::from_array(&s.env, &[7u8; 32]);
    let res = s.pool.try_redeem_batch(&s.merchant_a, &vec![&s.env, it]);
    assert_eq!(res, Err(Ok(Error::UnknownRoot)));
}

#[test]
fn old_root_evicted_from_history_fails() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let root8 = s.pool.latest_root();
    assert!(s.pool.is_known_root(&root8));
    let filler = commitments(&s.env, &v, 0..1);
    for _ in 0..64 {
        s.pool.deposit(&s.user, &filler);
    }
    assert!(!s.pool.is_known_root(&root8));
    let res = s
        .pool
        .try_redeem_batch(&s.merchant_a, &vec![&s.env, item(&s.env, &v["proofs"]["p0"])]);
    assert_eq!(res, Err(Ok(Error::UnknownRoot)));
}

#[test]
fn batch_with_one_bad_item_fails_atomically() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let mut bad = item(&s.env, &v["proofs"]["p2"]);
    bad.request_hash = hex_bytes(&s.env, v["proofs"]["p0"]["requestHash"].as_str().unwrap());
    let items = vec![
        &s.env,
        item(&s.env, &v["proofs"]["p0"]),
        item(&s.env, &v["proofs"]["p1"]),
        bad,
    ];
    let res = s.pool.try_redeem_batch(&s.merchant_a, &items);
    assert_eq!(res, Err(Ok(Error::InvalidProof)));
    assert_eq!(s.token.balance(&s.merchant_a), 0);
    assert_eq!(s.pool.stats().total_redeemed, 0);
    for p in ["p0", "p1", "p2"] {
        assert!(!s.pool.is_spent(&hex_bytes::<32>(
            &s.env,
            v["proofs"][p]["nullifierHash"].as_str().unwrap()
        )));
    }
    let paid = s.pool.redeem_batch(&s.merchant_a, &vec![&s.env, item(&s.env, &v["proofs"]["p0"])]);
    assert_eq!(paid, DENOM);
}

#[test]
fn duplicate_nullifier_in_batch_fails() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let it = item(&s.env, &v["proofs"]["p0"]);
    let res = s.pool.try_redeem_batch(&s.merchant_a, &vec![&s.env, it.clone(), it]);
    assert_eq!(res, Err(Ok(Error::DuplicateNullifierInBatch)));
}

#[test]
fn batch_cap_and_empty_batch() {
    let v = fx();
    let s = setup();
    deposit8(&s);
    let it = item(&s.env, &v["proofs"]["p0"]);
    let four = vec![&s.env, it.clone(), it.clone(), it.clone(), it];
    assert_eq!(
        s.pool.try_redeem_batch(&s.merchant_a, &four),
        Err(Ok(Error::BatchTooLarge))
    );
    assert_eq!(
        s.pool.try_redeem_batch(&s.merchant_a, &Vec::new(&s.env)),
        Err(Ok(Error::EmptyBatch))
    );
}

#[test]
fn deposit_validation() {
    let v = fx();
    let s = setup();
    assert_eq!(
        s.pool.try_deposit(&s.user, &Vec::new(&s.env)),
        Err(Ok(Error::EmptyDeposit))
    );
    let bad = vec![&s.env, BytesN::from_array(&s.env, &[0xffu8; 32])];
    assert_eq!(s.pool.try_deposit(&s.user, &bad), Err(Ok(Error::CommitmentOutOfField)));
    // Insufficient balance: user has 10_000_000, 101 tickets cost 10_100_000.
    // (Amount is derived from len * denomination, so a mismatched amount
    // cannot be expressed; underfunding is the failure mode.)
    let many = Vec::from_iter(&s.env, (0..101).map(|_| commitments(&s.env, &v, 0..1).get(0).unwrap()));
    assert!(s.pool.try_deposit(&s.user, &many).is_err());
    assert_eq!(s.pool.stats().total_deposits, 0);
}

#[test]
fn deposit_without_auth_fails() {
    let v = fx();
    let env = Env::default(); // no mock_all_auths
    env.budget().reset_unlimited();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let user = addr(&env, v["accounts"]["user"].as_str().unwrap());
    env.mock_all_auths();
    token::StellarAssetClient::new(&env, &sac.address()).mint(&user, &10_000_000);
    let pool_id = env.register(Pool, (admin, sac.address(), DENOM, vk(&env, &v), 20u32));
    let pool = PoolClient::new(&env, &pool_id);
    env.set_auths(&[]);
    let res = pool.try_deposit(&user, &commitments(&env, &v, 0..1));
    assert!(res.is_err(), "deposit without user auth must fail");
}

#[test]
fn encoding_vectors_match_js() {
    let v = fx();
    let s = setup();
    for entry in v["encoding"]["merchantHash"].as_array().unwrap() {
        let a = addr(&s.env, entry["address"].as_str().unwrap());
        assert_eq!(
            s.pool.merchant_hash(&a),
            hex_bytes::<32>(&s.env, entry["merchantHashHex"].as_str().unwrap())
        );
    }
    // requestHash Rust reference (sha256 + Poseidon) == JS vectors. The
    // contract receives requestHash as a public input; the server
    // recomputes it with this exact algorithm.
    use sha2::{Digest, Sha256};
    for entry in v["encoding"]["requestHash"].as_array().unwrap() {
        let mut h = Sha256::new();
        h.update(entry["method"].as_str().unwrap().to_uppercase().as_bytes());
        h.update([0x0a]);
        h.update(entry["path"].as_str().unwrap().as_bytes());
        h.update([0x0a]);
        h.update(entry["body"].as_str().unwrap().as_bytes());
        let digest: [u8; 32] = h.finalize().into();
        let mut hi = [0u8; 32];
        let mut lo = [0u8; 32];
        hi[16..].copy_from_slice(&digest[..16]);
        lo[16..].copy_from_slice(&digest[16..]);
        let inner = shadowpass_groth16::poseidon2(
            &s.env,
            &BytesN::from_array(&s.env, &hi),
            &BytesN::from_array(&s.env, &lo),
        );
        let out = shadowpass_groth16::poseidon2(
            &s.env,
            &inner,
            &shadowpass_groth16::field_from_u32(&s.env, 3),
        );
        assert_eq!(out, hex_bytes::<32>(&s.env, entry["requestHashHex"].as_str().unwrap()));
    }
}

#[test]
fn constructor_validation() {
    let v = fx();
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(Pool, (admin.clone(), sac.address(), 0i128, vk(&env, &v), 20u32))
    }));
    assert!(res.is_err());
}

#[test]
fn deposit_batch_sequences_match_js_roots() {
    // Cumulative batches 1,1,1,2,3 -> totals 1,2,3,5,8 with JS roots.
    let v = fx();
    let s = setup();
    let batches = [(0usize, 1usize), (1, 2), (2, 3), (3, 5), (5, 8)];
    for (from, to) in batches {
        let r = s.pool.deposit(&s.user, &commitments(&s.env, &v, from..to));
        assert_eq!(
            r,
            hex_bytes::<32>(&s.env, v["rootsAfterLeaves"][std::format!("{to}")].as_str().unwrap()),
            "root after {to} leaves"
        );
    }
    // deposit cap: 33 leaves in one call is rejected before any transfer
    let many = Vec::from_iter(&s.env, (0..33).map(|_| commitments(&s.env, &v, 0..1).get(0).unwrap()));
    assert_eq!(s.pool.try_deposit(&s.user, &many), Err(Ok(Error::DepositTooLarge)));
}
