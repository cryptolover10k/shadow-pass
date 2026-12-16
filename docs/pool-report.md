# ShadowPass — Phase 2 pool report

**Date:** 2026-12-16 · Pool contract, real `ticket_spend` verification key,
testnet deploy + seed + end-to-end deposit/prove/redeem. All numbers below
are measured on Stellar testnet (protocol 30) unless stated.

## Trusted setup

- **Phase 1 (public):** Hermez Powers of Tau, `powersOfTau28_hez_final_14.ptau`
  (54 contributions + beacon, power 14 = 16,384 constraints; circuit has
  5,388). Downloaded from https://circom.info/powersOfTau28_hez_final_14.ptau
  (the URL in the iden3/snarkjs README; the old Hermez S3 URL returns 403).
  Verified: blake2b-512
  `eeefbcf7…a831c1` matches the hash published in the snarkjs README, and
  `snarkjs powersOfTau.verify` returned `true` (3m37s on the build VM).
  File: 18,957,464 bytes, sha256 `489be9e5…f277895d`.
- **Phase 2 (mine, disclosed):** one contribution
  (`shadowpass-govmind-phase2-2026-12-16`) via `scripts/setup-circuits.mjs`.
  Production would need a proper multi-party ceremony.
- Artifacts committed in `circuits/artifacts/` (zkey 5.0 MB, wasm 1.8 MB —
  public proving parameters, needed by the web app; VK + provenance in
  `setup.json`). Re-running setup is a no-op unless `--force` (a fresh
  phase 2 would change the VK and orphan the deployed pool).

## Encoding spec (JS == Rust, shared vectors)

Defined in `packages/client/src/crypto.js` and
`contracts/pool/src/encoding.rs`; vectors in `test-vectors/encoding.json`,
asserted in Rust tests and against the deployed contract
(`merchant_hash` view matched JS exactly).

- `commitment = Poseidon(k, s)`, `nullifierHash = Poseidon(k, 1)`
- `merchantHash = Poseidon(Poseidon(hi, lo), 2)` where hi/lo are the two
  16-byte big-endian halves of the 32-byte strkey payload (ed25519 pubkey
  for G…, contract hash for C…). The pool **recomputes it from the merchant
  Address** in `redeem_batch` — it is never caller-supplied.
- `requestHash = Poseidon(Poseidon(hi, lo), 3)` over
  `sha256(UPPER(method) || 0x0a || path || 0x0a || body)`.
- Domain constants 1/2/3 separate nullifier/merchant/request Poseidon uses.

## Pool contract (`contracts/pool`)

Brief §7, with two measured deviations:

1. **Frontier batch insert instead of per-leaf Tornado insert.** One
   Poseidon hash costs ~1.1M instructions on testnet (permutation host
   function; sponge parameter loading amortised by reusing one
   `PoseidonSponge` — `poseidon_hash` per call reloads 204 round-constant
   U256s and costs ~2.16M/hash). Naive insertion is 20 hashes/leaf
   (45.9M instructions for 1 leaf, 20 leaves exceeded the budget).
   The frontier insert pairs leaves level-by-level and merges with the
   stored frontier: deposit of 32 leaves = 60.4M instructions simulated,
   fitting the cap. `MAX_DEPOSIT = 32`; clients chunk larger buys.
   A hand-rolled Poseidon over host Fr arithmetic was benchmarked and
   rejected: 28× more expensive than the permutation host function
   (outputs matched; bench contract deleted after measuring).
2. **Constructor instead of `init`** — one-time by construction.

Also: `redeem_batch` cap 3 (batch of 3 simulated at 101.7M resource
instructions and settled successfully; cap kept conservative), roots ring
buffer 64, typed `#[contracterror]` errors, `Deposit` event per leaf,
`Redeemed` event per batch, instance TTL bump-on-access (29→30 days).
Nullifier entries are **not** TTL-extended: extending each to 30 days cost
~274k stroops of rent per redeem, dwarfing the 100k-stroop ticket. New
persistent entries get the network minimum TTL (~7 days), then archive
(not delete); simulation auto-restores on access (Protocol 23+), so
double-spend protection holds and the settler pays restore rent for old
nullifiers.

Deposit amount is derived (`len × denomination`), so an amount mismatch
cannot be expressed; underfunding and missing auth are the failure modes
(both tested).

## Tests

`cargo test -p shadowpass-pool` — **17 passed**, with real Groth16 proofs
from deterministic labelled test tickets (`scripts/gen-fixtures.mjs`):
deposit roots match the JS Merkle tree (single, batch, and batch-sequence
deposits), valid redeem pays merchant, batch of 3, double-spend rejected,
proof for merchant A rejected for B (and B's own proof accepted), wrong
request hash, unknown root, root evicted after 64 further deposits, batch
with one bad item fails atomically (nothing marked/paid, good proofs still
redeem after), duplicate nullifier in batch, batch/deposit caps, deposit
validation, deposit without auth, encoding vectors JS==Rust, constructor
validation. Spike tests: 4 passed.

## Token decision

**Native XLM SAC** (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`,
derived locally with `stellar contract id asset --asset native`), denomination
100,000 stroops = 0.01 XLM per ticket.

Why not testnet USDC: Circle's faucet (faucet.circle.com) is a manual,
reCAPTCHA-gated web UI with no programmatic drip for Stellar (Circle's API
faucet doesn't support Stellar at all). The brief explicitly allows native
XLM if USDC funding is a pain. Nothing is faked: the pool is
denomination/token-configured, and swapping to USDC is constructor config
only — token `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
(Circle testnet USDC SAC, issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, derived and
matched against Stellar docs), denomination 100,000 = 0.01 USDC (Stellar
USDC has **7** decimals, not 6). What Francis would need to do for a USDC
redeploy: fund one testnet account, add the USDC trustline, claim from
faucet.circle.com (Stellar Testnet, paste G-address, reCAPTCHA), then
distribute programmatically. Merchants would also need USDC trustlines.

## Testnet deployment, seed, end-to-end

Pool: [`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`](https://stellar.expert/explorer/testnet/contract/CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2)
(deploy tx [`198d3117…`](https://stellar.expert/explorer/testnet/tx/198d31175dfd0d5011d81ed8adb42afc05f97fe995cb8a0aa011a485fc0f378d),
wasm `8547977a…`). Two earlier pool deployments were abandoned during
cost measurement (naive insert, then nullifier-TTL rent) before any
seeding of the final contract; only this one is recorded in
`deployments/testnet.json`.

Seed: **240 tickets from 12 friendbot accounts** (20 each, secrets
discarded), e.g. [`1834e133…`](https://stellar.expert/explorer/testnet/tx/1834e133f25246897053187f3ad942b11813bea2bbe2bb295fc17a194756eedf).
Seed deposit fee ≈112k stroops per 20 tickets after the first.

End-to-end (`scripts/e2e-testnet.mjs`, real tickets, secrets only in
gitignored `.local/`):

| Step | Tx | Fee (stroops) | Instructions (sim) |
|---|---|---|---|
| Deposit 100 tickets (32+32+32+4) | [`9fdb0673…`](https://stellar.expert/explorer/testnet/tx/9fdb0673a782a19eec67bab6c7d11c99963571f9e23b186b28b5fed62624a5e8) +3 | 469,591 total | ≤63.9M/tx |
| Prove ticket (leaf 240, depth 20) | — | — | 2,782 ms in Node, off-chain verify ok |
| `redeem_batch` ×1 | [`0636d0e9…`](https://stellar.expert/explorer/testnet/tx/0636d0e9410cedc1989c2dd41980384f31c79e421ad5141b0a07e965faad494f) | 87,179 | 37.0M |
| Double-spend same ticket | simulation | — | rejected `Error(Contract, #12)` = NullifierAlreadySpent |
| `redeem_batch` ×3 | [`dd66db7e…`](https://stellar.expert/explorer/testnet/tx/dd66db7ede2e089e80525ddab3356c728c5bb519f5406f498423c28ef41d8734) | 239,591 | 101.7M |

Merchant balance: 99,999,268,462 → 99,999,281,283 stroops after redeem×1
(+100,000 ticket − 87,179 fee) → 99,999,341,692 after redeem×3
(+300,000 − 239,591). Local JS tree root matched the contract root
exactly after 340 leaves. Final stats: deposits 340, redeemed 4.

Honest cost note: settlement fee is ~80k stroops (0.008 XLM) per proof at
testnet prices, against a 0.01 XLM ticket — mostly nullifier-entry rent
plus BN254 pairing resource fees. Batching 3 barely helps per-proof
because each proof still pays its own pairing + nullifier entry. This is
a real economic constraint to state in the submission; mitigations
(larger denomination pools, aggregated proofs) are stretch items.

## Reproduce

```
npm install
node scripts/setup-circuits.mjs   # public ptau + phase 2 (no-op if artifacts exist)
node scripts/gen-fixtures.mjs     # deterministic test fixtures/vectors
cargo test -p shadowpass-pool -p spike-verify
scripts/deploy.sh                 # build + deploy pool to testnet
scripts/seed.sh                   # 12 accounts x 20 tickets
node scripts/e2e-testnet.mjs      # deposit 100, prove, redeem 1 + 3, double-spend check
```

Environment quirk (not a product issue): this VM's egress proxy breaks the
stellar CLI's direct RPC/friendbot; scripts use the JS SDK + direct
friendbot, which work through the proxy. On a normal machine everything
above runs as-is.
