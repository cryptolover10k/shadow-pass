# ShadowPass

**Pay for any API. Leave no trail.** Anonymous pay-per-request for AI agents and APIs on Stellar testnet: prepaid zero-knowledge tickets, a custom x402 `shadow-pass` scheme, and batched on-chain settlement. I built this for Stellar Hacks: Full Orbit (team GovMind).

> Status: pool contract live on Stellar testnet with seeded anonymity set and end-to-end deposit/prove/redeem proven. SDKs and web app are next. Testnet only, not audited, no real funds.

## Pool on testnet

- Contract: [`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`](https://stellar.expert/explorer/testnet/contract/CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2) — native XLM SAC, 0.01 XLM/ticket, depth 20 (USDC swap is constructor config only; Circle's testnet faucet is manual/reCAPTCHA-only, see [docs/pool-report.md](docs/pool-report.md))
- Seeded: 240 tickets from 12 accounts (seed secrets discarded, unspendable by design)
- Deposit 100 tickets: [`9fdb0673…`](https://stellar.expert/explorer/testnet/tx/9fdb0673a782a19eec67bab6c7d11c99963571f9e23b186b28b5fed62624a5e8) (+3 chunk txs, cap 32/tx)
- Redeem 1 proof: [`0636d0e9…`](https://stellar.expert/explorer/testnet/tx/0636d0e9410cedc1989c2dd41980384f31c79e421ad5141b0a07e965faad494f) · redeem batch of 3: [`dd66db7e…`](https://stellar.expert/explorer/testnet/tx/dd66db7ede2e089e80525ddab3356c728c5bb519f5406f498423c28ef41d8734) · double-spend rejected by nullifier check
- Full evidence, costs and reproduce steps: [docs/pool-report.md](docs/pool-report.md)

## How it works

1. Deposit into a pool contract and get fixed-value tickets. The contract stores only Poseidon commitments in a Merkle tree.
2. An API answers `402 Payment Required` with the `shadow-pass` scheme. The agent pays with a zero-knowledge proof — "I own an unspent ticket" — plus a nullifier that marks the ticket spent without revealing which ticket it was.
3. The API verifies the proof off-chain in milliseconds and answers at once.
4. The API settles proofs in batches on Stellar and is paid from the pool.

x402 note: current x402 v2 uses `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` headers (legacy `X-PAYMENT` is also seen in the wild). The server SDK will support both; the scheme name here is `shadow-pass`.

## Trusted setup disclosure

Groth16 needs a trusted setup. Phase 1 is the public Hermez Powers of Tau (`powersOfTau28_hez_final_14.ptau`, 54 contributions + beacon; blake2b verified against the snarkjs README and `powersoftau verify` passed). Phase 2 is one contribution by me for this hackathon, disclosed in `circuits/artifacts/setup.json`; production would need a proper multi-party ceremony. (The Phase 1 spike used a locally generated setup, since replaced.)

## Honest limits

- **Anonymity set:** privacy is only as strong as the number of unspent tickets in the pool. On testnet I seed many deposits; I say so.
- **Timing:** depositing and spending a minute later can be linked by timing. Buy ahead.
- **Fixed denominations** are required; mixed amounts would leak.
- **Settlement race:** a ticket shown to two merchants before settlement pays only the first to settle. Acceptable for 1¢ tickets.
- **Network privacy:** ShadowPass hides who *paid*, not your IP address (use Tor or a VPN for that).
- **The trusted setup** was done by me for the hackathon; production needs a proper ceremony.
- **Not audited.** Testnet only.
- **The demo API's answers are canned,** not medical advice.

## Spike evidence

**GO (2026-12-16):** a Groth16/BN254 proof verifies on Stellar testnet — contract [`CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR`](https://stellar.expert/explorer/testnet/contract/CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR), verify tx [`0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348) returning `true` for 10,530 stroops. Full evidence in [docs/spike-report.md](docs/spike-report.md).

## Built with

Soroban (BN254 + Poseidon host functions, CAP-0074/0075), Circom/snarkjs (Groth16 over BN254), x402, Next.js (web app, coming).
