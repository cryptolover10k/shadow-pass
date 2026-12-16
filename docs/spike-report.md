# ShadowPass — Phase 1 spike report (go/no-go)

**Date:** 2026-12-16 · **Verdict: GO.** A Groth16 proof over BN254, generated
with Circom/snarkjs from a Poseidon-preimage circuit, verifies on Stellar
testnet through the BN254 host functions (CAP-0074), and Poseidon(t=3) agrees
across circomlibjs, the Circom circuit and the Soroban contract (CAP-0075
permutation via the `soroban-poseidon` crate). The full `ticket_spend`
circuit at Merkle depth 20 also compiles, proves and verifies off-chain.

## Versions (verified against crates.io / GitHub releases / RPC, 2026-12-16)

| Tool | Version |
|---|---|
| rustc / cargo | 1.100.1 (stable, minimal profile) + `wasm32v1-none` target |
| stellar CLI | 30.1.0 (prebuilt binary) |
| soroban-sdk | 30.0.0 |
| soroban-poseidon | 30.0.0 |
| circom | 2.2.3 (prebuilt binary) |
| snarkjs | 0.8.0 |
| circomlib / circomlibjs | 2.0.5 / 0.1.7 |
| Node / npm | v24.22.1 / 10.9.4 |
| Testnet protocol | **30** (RPC `getNetwork`: `"protocolVersion":30`) |

## What was built

- `circuits/spike_preimage.circom` — `commitment = Poseidon(k, s)`, commitment
  public, `k`/`s` private. 243 non-linear constraints.
- `circuits/ticket_spend.circom` — depth-20 Merkle membership + nullifier +
  merchant/request binding (brief §5). 5,388 non-linear constraints,
  4 public / 42 private inputs.
- `contracts/spike-verify` — VK stored by the constructor;
  `verify(proof, public_inputs) -> Result<bool, Error>` checks
  `e(-A,B)·e(α,β)·e(vk_x,γ)·e(C,δ) == 1` with `env.crypto().bn254()`
  (`g1_add`, `g1_mul`, `pairing_check`, `Neg` for `-A`), rejects public inputs
  `>= r` (BN254 scalar modulus) with a typed error, and exposes
  `poseidon2(a, b)` = `soroban_poseidon::poseidon_hash::<3, Bn254Fr>`.
  Encodings: G1 `be(x)||be(y)`, G2 `be(x_c1)||be(x_c0)||be(y_c1)||be(y_c0)`
  (Ethereum/Soroban), Fr be32. snarkjs emits G2 as `[[x_c0,x_c1],[y_c0,y_c1]]`,
  so each coordinate pair is swapped when encoding (`scripts/spike.mjs`).
- `test-vectors/` — `poseidon.json` (4 vectors), `spike-proof.json`
  (deterministic spike values k=12345, s=67890 — not a real ticket; VK, proof,
  public input in Soroban hex plus the raw snarkjs JSON), `timings.json`.
- `scripts/spike.mjs` — regenerates vectors, setup, proofs and timings.

## Trusted setup (disclosed)

Spike only: a **locally generated** Powers of Tau (power 14, one contribution,
546 s on this throttled VM) plus one phase-2 contribution per circuit.
The hackathon build must use a **public** Powers of Tau file plus my own
phase 2, disclosed in the README; production would need a real ceremony.
`.ptau`/`.zkey` files are gitignored.

## Evidence

Off-chain (`node scripts/spike.mjs`):

```
spike_preimage: prove ms=276,272,245 verify=true
ticket_spend:   prove ms=2335,2226,2184 verify=true
```

Proving time: spike ≈0.25 s; **ticket_spend depth 20 ≈2.2 s** in Node on this
1.5-CPU throttled VM (a normal laptop/agent host should be faster). Depth 20
stays; no need to drop to 16.

Contract tests (`cargo test -p spike-verify`): **4 passed** —
valid proof verifies, tampered public input returns `false`, out-of-field
public input returns `Error::PublicInputOutOfField`, and all 4 Poseidon
vectors match circomlibjs exactly. Example vector:
`Poseidon(1,2) = 7853200120776062878684798364095072458815029376092732009249414926327459813530`
(`0x115cc0f5…189a`), reproduced on-chain by `poseidon2` (simulation).

Testnet (deployer `GAMU3RKRYQIKXCX5OPGI3FZ7FISG3APCIPFX4BO6AJQJODES4TWN3YNW`,
friendbot-funded; secret only in the local stellar identity config):

| Step | Hash / ID | Fee charged |
|---|---|---|
| WASM upload | [`c282cba4…`](https://stellar.expert/explorer/testnet/tx/c282cba44a271762b16b3ec1aca0af70d274f7752aa62d046094125cc244fa6c) | 65,501,877 stroops (rent for 22,674 B WASM) |
| Deploy (VK in constructor) | [`f4406ca5…`](https://stellar.expert/explorer/testnet/tx/f4406ca552caf612bd4516237560ba2860926100e48828ec38b1156cbe35cad2) | 382,653 stroops |
| Contract | [`CD4WSWDD…DRR`](https://stellar.expert/explorer/testnet/contract/CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR) | — |
| `verify` (real proof) → `true` | [`0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348) | **10,530 stroops** |
| `verify` (tampered public input 999) | simulation → `false` | — |

## Per-proof on-chain cost → batch size

One `verify` (1 public input): **27,569,414 CPU instructions** (from the tx
envelope resources), fee charged **10,530 stroops = 0.001053 XLM**
(inclusion 100 + non-refundable resource 10,410 + refundable 20).
The per-transaction instruction cap is 100,000,000, so
`floor(100M / 27.6M) = ` **at most 3 proofs per transaction**.
`ticket_spend` has 4 public inputs (3 extra `g1_mul`+`g1_add` for `vk_x`), so
its per-proof cost will be somewhat higher; the pool phase must re-measure,
but the design assumption is now: **`redeem_batch` takes ≤3 proofs and the
settler sends several transactions** (brief §6.3 anticipated exactly this).
Fee per proof at testnet prices is ~0.001 XLM — negligible against a 1¢ ticket.

## Brief corrections / findings

1. **Protocol is 30 now**, not 25/26: soroban-sdk 30.0.0, stellar-cli 30.1.0,
   target `wasm32v1-none`, and contracts must be built with
   `stellar contract build` (plain `cargo build` is rejected by SDK ≥28).
2. **Poseidon host functions are permutation primitives, not a hash**
   (CAP-0075). The ready-made hash is the separate `soroban-poseidon` crate
   (Stellar's rs-soroban-poseidon); its `poseidon_hash::<3, Bn254Fr>` matches
   circomlib/circomlibjs exactly (proven by the shared vectors).
3. BN254 types are `Bn254G1Affine` / `Bn254G2Affine` / `Bn254Fr` in
   `soroban_sdk::crypto::bn254`, accessed via `env.crypto().bn254()`;
   G2 encoding is `be(c1)||be(c0)` per coordinate (swap snarkjs pairs).
4. snarkjs 0.8.0 API change: `powersOfTau.newAccumulator` takes a curve
   object (`snarkjs.curves.getCurveFromName("bn128")`), not the string.
5. x402: current v2 headers are `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE`
   (legacy `X-PAYMENT` also seen) — the server SDK will support both.
6. Environment quirk (not a product issue): this VM's egress proxy breaks the
   stellar CLI's direct RPC connection and friendbot-via-CLI funding; a local
   RPC forwarder (Node fetch through the proxy) and direct friendbot worked.
   Anyone reproducing on a normal machine will not hit this.

## Next (pool phase)

Pool contract with the same verifier code, `redeem_batch` capped at 3,
re-measure cost with 4 public inputs, public ptau + phase 2 for the real
`ticket_spend` VK, then client/server SDKs. Nothing is needed from Francis
for the spike itself.
