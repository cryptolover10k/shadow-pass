# ShadowPass pool contract

Fixed-denomination prepaid ZK tickets on Soroban. `deposit` inserts
Poseidon commitments into a depth-20 Merkle tree (frontier batch insert,
max 32 leaves/tx — instruction-budget measured, see
[docs/pool-report.md](../../docs/pool-report.md)); `redeem_batch` verifies
up to 3 Groth16 `ticket_spend` proofs, marks nullifiers, and pays the
merchant. `merchantHash` is recomputed from the merchant address inside
the contract.

Build: `stellar contract build --package shadowpass-pool`
Test: `cargo test -p shadowpass-pool` (fixtures: `node scripts/gen-fixtures.mjs`)
Deploy/seed: `scripts/deploy.sh`, `scripts/seed.sh`
