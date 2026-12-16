#![no_std]
//! ShadowPass pool: fixed-denomination prepaid ZK tickets.
//!
//! deposit(from, commitments): pays len * denomination into the pool and
//! inserts each Poseidon commitment as a Merkle leaf (depth 20). Only
//! commitments are stored; nothing links a deposit to a later spend.
//!
//! redeem_batch(merchant, items): verifies up to 3 Groth16 ticket_spend
//! proofs (public inputs root, nullifierHash, merchantHash, requestHash),
//! marks the nullifiers spent and pays the merchant n * denomination.
//! merchantHash is recomputed from the merchant Address inside the
//! contract, so a proof bound to merchant A cannot be redeemed by B.
//! Batch cap 3: one BN254 Groth16 verify costs ~27.6M of the 100M
//! per-transaction instruction budget (measured on testnet, Phase 1).
//!
//! Atomicity: every item is checked before any nullifier is marked or any
//! payment is made, and a failed invocation rolls back regardless.
mod encoding;

use shadowpass_groth16::{is_field_element, verify, PoseidonHasher, Proof, VerificationKey};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Vec,
};

pub const MAX_BATCH: u32 = 3;
/// Per-transaction deposit cap. Measured on testnet: one Poseidon hash
/// costs ~1.1M instructions (permutation host fn, sponge reused), and the
/// frontier batch insert below needs ~51 hashes for 32 leaves, fitting
/// the 100M instruction cap. Clients chunk larger buys into 32s.
pub const MAX_DEPOSIT: u32 = 32;
pub const ROOTS_HISTORY: u32 = 64;
// TTL: bump-on-access. 17_280 ledgers ~= 1 day at ~5s ledgers.
const TTL_THRESHOLD: u32 = 501_120; // ~29 days
const TTL_EXTEND_TO: u32 = 518_400; // ~30 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    NotInitialized = 1,
    InvalidDenomination = 2,
    InvalidDepth = 3,
    InvalidVerificationKey = 4,
    EmptyDeposit = 5,
    DepositTooLarge = 6,
    CommitmentOutOfField = 7,
    TreeFull = 8,
    EmptyBatch = 9,
    BatchTooLarge = 10,
    UnknownRoot = 11,
    NullifierAlreadySpent = 12,
    DuplicateNullifierInBatch = 13,
    InvalidProof = 14,
    PublicInputOutOfField = 15,
    UnsupportedMerchantAddress = 16,
    AmountOverflow = 17,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
    /// Price of one ticket, in the token's smallest unit
    /// (e.g. 100_000 = 0.01 XLM in stroops, or 0.01 USDC at 7 decimals).
    pub denomination: i128,
    pub vk: VerificationKey,
    pub depth: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct RedeemItem {
    pub proof: Proof,
    pub root: BytesN<32>,
    pub nullifier_hash: BytesN<32>,
    pub request_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Stats {
    pub next_leaf_index: u32,
    pub total_deposits: u32,
    pub total_redeemed: u32,
    pub latest_root: BytesN<32>,
}

#[contracttype]
enum DataKey {
    Config,
    NextLeafIndex,
    Frontier,
    ZeroHashes,
    Roots,
    TotalRedeemed,
    Nullifier(BytesN<32>),
}

#[contractevent]
pub struct Deposit {
    pub leaf_index: u32,
    pub commitment: BytesN<32>,
}

#[contractevent]
pub struct Redeemed {
    #[topic]
    pub merchant: Address,
    pub count: u32,
    pub amount: i128,
}

#[contract]
pub struct Pool;

#[contractimpl]
impl Pool {
    /// One-time initialisation (constructor: cannot be called again).
    /// Computes the zero hashes and the empty-tree root.
    pub fn __constructor(
        env: Env,
        admin: Address,
        token: Address,
        denomination: i128,
        vk: VerificationKey,
        depth: u32,
    ) -> Result<(), Error> {
        if denomination <= 0 {
            return Err(Error::InvalidDenomination);
        }
        if depth == 0 || depth > 32 {
            return Err(Error::InvalidDepth);
        }
        // ticket_spend has 4 public inputs -> ic has 5 entries.
        if vk.ic.len() != 5 {
            return Err(Error::InvalidVerificationKey);
        }
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        let mut hasher = PoseidonHasher::new(&env);
        let mut zeros: Vec<BytesN<32>> = Vec::new(&env);
        zeros.push_back(zero.clone());
        for i in 0..depth {
            let z = zeros.get(i).unwrap();
            let next = hasher.hash2(&z, &z);
            zeros.push_back(next);
        }
        let empty_root = zeros.get(depth).unwrap();
        // Frontier[level] is valid iff bit `level` of next_leaf_index is
        // set (binary decomposition of the leaf count).
        let mut frontier: Vec<BytesN<32>> = Vec::new(&env);
        for i in 0..depth {
            frontier.push_back(zeros.get(i).unwrap());
        }
        let mut roots: Vec<BytesN<32>> = Vec::new(&env);
        roots.push_back(empty_root);

        let s = env.storage().instance();
        s.set(
            &DataKey::Config,
            &Config { admin, token, denomination, vk, depth },
        );
        s.set(&DataKey::NextLeafIndex, &0u32);
        s.set(&DataKey::Frontier, &frontier);
        s.set(&DataKey::ZeroHashes, &zeros);
        s.set(&DataKey::Roots, &roots);
        s.set(&DataKey::TotalRedeemed, &0u32);
        Self::bump_instance(&env);
        Ok(())
    }

    /// Deposit `commitments.len()` tickets. Transfers
    /// len * denomination from `from` (authorised by `from`), inserts the
    /// leaves, records the new root, emits one Deposit event per leaf
    /// (clients rebuild the tree from these events). Returns the new root.
    pub fn deposit(
        env: Env,
        from: Address,
        commitments: Vec<BytesN<32>>,
    ) -> Result<BytesN<32>, Error> {
        let cfg = Self::config(env.clone())?;
        let n = commitments.len();
        if n == 0 {
            return Err(Error::EmptyDeposit);
        }
        if n > MAX_DEPOSIT {
            return Err(Error::DepositTooLarge);
        }
        for c in commitments.iter() {
            if !is_field_element(&c) {
                return Err(Error::CommitmentOutOfField);
            }
        }
        let s = env.storage().instance();
        let mut next_leaf: u32 = s.get(&DataKey::NextLeafIndex).unwrap();
        if next_leaf as u64 + n as u64 > (1u64 << cfg.depth) {
            return Err(Error::TreeFull);
        }
        let amount = cfg
            .denomination
            .checked_mul(n as i128)
            .ok_or(Error::AmountOverflow)?;

        from.require_auth();
        token::Client::new(&env, &cfg.token).transfer(
            &from,
            &env.current_contract_address(),
            &amount,
        );

        let zeros: Vec<BytesN<32>> = s.get(&DataKey::ZeroHashes).unwrap();
        let mut frontier: Vec<BytesN<32>> = s.get(&DataKey::Frontier).unwrap();
        let mut hasher = PoseidonHasher::new(&env);
        // Frontier batch insert: pair leaves level by level, merging with
        // the stored frontier where the batch starts mid-subtree. This
        // shares internal-node hashes across the batch (~51 hashes for
        // 32 leaves at depth 20, vs 640 for naive per-leaf insertion).
        let first_leaf = next_leaf;
        let mut items = commitments.clone();
        let mut start = next_leaf;
        for level in 0..cfg.depth {
            if items.is_empty() {
                break;
            }
            let mut next_items: Vec<BytesN<32>> = Vec::new(&env);
            let mut i = 0u32;
            if start % 2 == 1 {
                let combined = hasher.hash2(&frontier.get(level).unwrap(), &items.get(0).unwrap());
                next_items.push_back(combined);
                i = 1;
            }
            while i + 1 < items.len() {
                let combined = hasher.hash2(&items.get(i).unwrap(), &items.get(i + 1).unwrap());
                next_items.push_back(combined);
                i += 2;
            }
            if i < items.len() {
                frontier.set(level, items.get(i).unwrap());
            }
            items = next_items;
            start /= 2;
        }
        next_leaf += n;
        let root = if next_leaf as u64 == (1u64 << cfg.depth) {
            items.get(0).unwrap()
        } else {
            // Fold the frontier with zero hashes to get the new root.
            let mut acc = zeros.get(0).unwrap();
            for level in 0..cfg.depth {
                if (next_leaf >> level) & 1 == 1 {
                    acc = hasher.hash2(&frontier.get(level).unwrap(), &acc);
                } else {
                    acc = hasher.hash2(&acc, &zeros.get(level).unwrap());
                }
            }
            acc
        };
        for (j, commitment) in commitments.iter().enumerate() {
            Deposit { leaf_index: first_leaf + j as u32, commitment }.publish(&env);
        }

        let mut roots: Vec<BytesN<32>> = s.get(&DataKey::Roots).unwrap();
        roots.push_back(root.clone());
        while roots.len() > ROOTS_HISTORY {
            roots.remove(0);
        }
        s.set(&DataKey::NextLeafIndex, &next_leaf);
        s.set(&DataKey::Frontier, &frontier);
        s.set(&DataKey::Roots, &roots);
        Self::bump_instance(&env);
        Ok(root)
    }

    /// Settle up to MAX_BATCH ticket proofs to `merchant`. Atomic: if any
    /// item fails (unknown root, spent/duplicate nullifier, invalid proof)
    /// nothing is marked and nothing is paid. Returns the amount paid.
    pub fn redeem_batch(
        env: Env,
        merchant: Address,
        items: Vec<RedeemItem>,
    ) -> Result<i128, Error> {
        let cfg = Self::config(env.clone())?;
        let n = items.len();
        if n == 0 {
            return Err(Error::EmptyBatch);
        }
        if n > MAX_BATCH {
            return Err(Error::BatchTooLarge);
        }
        merchant.require_auth();
        let merchant_hash =
            encoding::merchant_hash(&env, &merchant).ok_or(Error::UnsupportedMerchantAddress)?;

        // Check everything before changing any state.
        for (i, item) in items.iter().enumerate() {
            if !Self::is_known_root(env.clone(), item.root.clone()) {
                return Err(Error::UnknownRoot);
            }
            if Self::is_spent(env.clone(), item.nullifier_hash.clone()) {
                return Err(Error::NullifierAlreadySpent);
            }
            for (j, other) in items.iter().enumerate() {
                if j > i && other.nullifier_hash == item.nullifier_hash {
                    return Err(Error::DuplicateNullifierInBatch);
                }
            }
            let public_inputs = soroban_sdk::vec![
                &env,
                item.root.clone(),
                item.nullifier_hash.clone(),
                merchant_hash.clone(),
                item.request_hash.clone(),
            ];
            match verify(&env, &cfg.vk, &item.proof, &public_inputs) {
                Ok(true) => {}
                Ok(false) => return Err(Error::InvalidProof),
                Err(_) => return Err(Error::PublicInputOutOfField),
            }
        }

        let amount = cfg
            .denomination
            .checked_mul(n as i128)
            .ok_or(Error::AmountOverflow)?;
        // Nullifier entries are deliberately NOT TTL-extended: extending
        // each one to 30 days cost ~274k stroops of rent per redeem
        // (measured on testnet), dwarfing a 100k-stroop ticket. A new
        // persistent entry gets the network minimum TTL (~7 days); after
        // that it archives rather than deletes, and simulation
        // auto-restores it on access (Protocol 23+), so double-spend
        // protection is preserved — the settler just pays restore rent
        // for old nullifiers. See docs/pool-report.md.
        let persistent = env.storage().persistent();
        for item in items.iter() {
            persistent.set(&DataKey::Nullifier(item.nullifier_hash.clone()), &true);
        }
        token::Client::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &merchant,
            &amount,
        );
        let s = env.storage().instance();
        let redeemed: u32 = s.get(&DataKey::TotalRedeemed).unwrap();
        s.set(&DataKey::TotalRedeemed, &(redeemed + n));
        Self::bump_instance(&env);
        Redeemed { merchant, count: n, amount }.publish(&env);
        Ok(amount)
    }

    pub fn is_known_root(env: Env, root: BytesN<32>) -> bool {
        let roots: Vec<BytesN<32>> = match env.storage().instance().get(&DataKey::Roots) {
            Some(r) => r,
            None => return false,
        };
        roots.iter().any(|r| r == root)
    }

    pub fn is_spent(env: Env, nullifier_hash: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .get::<_, bool>(&DataKey::Nullifier(nullifier_hash))
            .unwrap_or(false)
    }

    pub fn latest_root(env: Env) -> Result<BytesN<32>, Error> {
        let roots: Vec<BytesN<32>> = env
            .storage()
            .instance()
            .get(&DataKey::Roots)
            .ok_or(Error::NotInitialized)?;
        Ok(roots.get(roots.len() - 1).unwrap())
    }

    pub fn stats(env: Env) -> Result<Stats, Error> {
        let s = env.storage().instance();
        let next_leaf_index: u32 =
            s.get(&DataKey::NextLeafIndex).ok_or(Error::NotInitialized)?;
        Ok(Stats {
            next_leaf_index,
            total_deposits: next_leaf_index,
            total_redeemed: s.get(&DataKey::TotalRedeemed).unwrap_or(0),
            latest_root: Self::latest_root(env)?,
        })
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)
    }

    /// merchantHash for an address, exactly as redeem_batch computes it.
    pub fn merchant_hash(env: Env, merchant: Address) -> Result<BytesN<32>, Error> {
        encoding::merchant_hash(&env, &merchant).ok_or(Error::UnsupportedMerchantAddress)
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}

#[cfg(test)]
mod test;
