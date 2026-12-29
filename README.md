# ShadowPass

[![CI](https://github.com/cryptolover10k/shadow-pass/actions/workflows/ci.yml/badge.svg)](https://github.com/cryptolover10k/shadow-pass/actions/workflows/ci.yml)
![scenarios](https://img.shields.io/badge/scenarios-100%2F100-brightgreen)
![tests](https://img.shields.io/badge/tests-72%20passing-brightgreen)
![live](https://img.shields.io/badge/live-Stellar%20testnet-7C5CFF)
![Soroban](https://img.shields.io/badge/Soroban-BN254%20%2B%20Poseidon-D4FF3A)

**Pay for any API. Leave no trail. ShadowPass lets an AI agent pay an
API per request with a zero-knowledge proof instead of its wallet, so
the API gets paid and never learns who paid.**

Normal pay-per-request (x402's standard scheme) settles as a public
transfer from the payer's wallet. Every question an agent asks, every
API it uses, every amount and timestamp is on chain, tied to one
address, forever. I built ShadowPass for Stellar Hacks: Full Orbit
(team GovMind) to remove exactly that trail: prepaid fixed-value
tickets in a Soroban pool, a custom x402 `shadow-pass` scheme where
the payment is a Groth16 proof, and batched on-chain settlement.

> **What it means for you.** You deposit once and hold tickets worth
> 0.1 XLM each. Each API request is paid by proving "I own an unspent
> ticket" — the API verifies the proof in milliseconds, answers at
> once, and settles batches of proofs on Stellar later. The chain
> sees a deposit into a shared pool and a batch payout to the API. It
> never sees which deposit paid for which request, and the API cannot
> tell whether two requests came from the same agent.

**Live on Stellar testnet now.** Pool
[`CDP6VC5I…WUABME`](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME)
(0.1 XLM/ticket, seeded with 240 tickets so early spenders hide among
many): 2,745 tickets deposited, 496 redeemed, **2,249 nominally
unspent tickets** when I re-checked on 2026-12-29 with
[`npm run verify:evidence`](evidence/README.md) — nominal, because
that count includes the 240 seed tickets and test tickets whose
secrets were discarded; the effective set hiding a real spender is
smaller, as disclosed below. A recorded batch of
3 proofs settled from the pool to the demo merchant:
[`d37711ca…`](https://stellar.expert/explorer/testnet/tx/d37711ca107387753a2a48b13c01e218879a44dce35ac505470d9c95935b04b1).

**[Live app](https://shadowpass.govmind.xyz)** ·
**[Demo video (1:32)](https://youtu.be/1-tAz6vrnDQ)** ·
**[GitHub](https://github.com/cryptolover10k/shadow-pass)** ·
[Demo merchant API](https://shadowpass-merchant.onrender.com) ·
[Pool contract](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME) ·
[Check every number](#check-it-yourself-in-90-seconds)

Testnet only, not audited, no real funds. The demo API's answers are
canned demo content with a disclaimer, not medical advice.

### Who it's for

AI agents and APIs paying per request where the payer trail itself is
sensitive — health, legal, trading data. The client SDK pays 402s
automatically from a `fetch` wrapper; the server SDK is Express
middleware, so an API adds anonymous per-request pricing without
accounts or API keys.

<table>
<tr>
<td><img src="docs/screenshots/fix2-live-demo-receipt.png" width="300" alt="Live demo: a question answered, receipt line 'Paid 0.1 XLM with a ticket, payer hidden', What-the-API-saw panel showing payer Unknown"></td>
<td><img src="docs/screenshots/fix2-merchant-settle.png" width="300" alt="Merchant screen after Settle now: 0.1 XLM earned (settled), one settlement batch transaction listed"></td>
<td><img src="docs/screenshots/fix2-chain-sees.png" width="300" alt="What the chain sees: normal payments naming one wallet three times vs a pool deposit, tickets mixed together, and batch payouts to the merchant"></td>
</tr>
<tr>
<td>Live demo with receipt</td>
<td>Merchant settle</td>
<td>What the chain sees</td>
</tr>
</table>

*Screenshots captured 2026-12-17 from the live site during one real run
on the current 0.1 XLM pool: a fresh browser wallet bought 10 tickets
([deposit tx `80e73203…`](https://stellar.expert/explorer/testnet/tx/80e73203ddc511fe0a2558e48d093e3b8f72c5b6057690461fb0a582ddd6be94)),
asked one question paid with a ticket proof (receipt in shot 1, payer
hidden), then settled that proof from the Merchant screen
([batch tx `56079510…`](https://stellar.expert/explorer/testnet/tx/560795105a50f70b65f1709384d3986a7acebbcc8bc036335ee1fa31cef96fa9)).
Older dated screenshots are in [docs/web-report.md](docs/web-report.md).*

### What only ShadowPass does

- **The payment carries a proof, not an identity.** In the
  `shadow-pass` x402 scheme the `PAYMENT-SIGNATURE` payload is a
  Groth16 proof plus public inputs (root, nullifier, merchant hash,
  request hash). There is no payer address anywhere in the request,
  so there is nothing for the API or the chain to link.
- **The API answers in milliseconds and settles later.** Proof
  verification is off-chain (31–64ms measured after warm-up); the
  merchant queues proofs and settles them on Stellar in batches of
  up to 3, paid from the pool. No facilitator, no per-request chain
  transaction, no waiting for a ledger before answering.
- **A proof cannot be redirected to another merchant.** The pool
  contract recomputes the merchant hash from the redeeming merchant's
  own address, and the request hash binds the proof to one exact
  method/path/body. Replay, tampered body and wrong-merchant proofs
  are all rejected and tested.
- **A fresh wallet can still sync after RPC forgets.** Soroban RPC
  keeps only ~7 days of deposit events. ShadowPass publishes a
  root-verified leaf snapshot daily, so a judge arriving weeks later
  rebuilds the Merkle tree from snapshot + newer events and checks
  the root against the contract before trusting it.
- **Every number below is re-checked against public sources** by one
  script, with no keys: [`npm run verify:evidence`](evidence/README.md).

### What the evidence shows

Each finding links to its data and to the check that re-reads it.

1. **A Groth16 proof verifies on Stellar.** The spike contract
   returned `true` for a real BN254 proof on testnet
   ([verify tx `0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348),
   10,530 stroops) before I built anything on top of it.
   [Spike report](docs/spike-report.md)
2. **The full loop works against the production merchant.** A fresh
   wallet deposited 10 tickets
   ([`c5bb138b…`](https://stellar.expert/explorer/testnet/tx/c5bb138b75e49824a365fa5bdcee6e9c5766f15f0c4903244854f5735ca671e0)),
   paid for 3 questions with proofs, and the merchant settled that
   batch of 3 from the pool
   ([`d37711ca…`](https://stellar.expert/explorer/testnet/tx/d37711ca107387753a2a48b13c01e218879a44dce35ac505470d9c95935b04b1),
   0.3 XLM, fee 283,000 stroops). The screenshot session above is a
   second, separate recorded run (deposit `80e73203…`, batch
   `56079510…`); both are real, different wallets, different batches.
3. **Spent tickets stay spent.** Resending a payment is rejected
   `HTTP 402 nullifier_reused` before any answer is served — try the
   "Replay the last payment" button on the live demo. On chain, a
   double-spend redeem is rejected by the nullifier check (contract
   error #12, recorded in `deployments/testnet.json`).
   [Scenario #17](docs/test-report-50.md#the-51-scenarios)
4. **51 scenarios 51/51, 100 harder scenarios 100/100, a 48-case
   stress test, then 40 attacks trying to break it — 33 held, 7
   documented limits reproduced, 0 broke.** Linkability inspection,
   forged/mutated proofs, concurrent double-spend (exactly 1 of 10
   served), settlement front-running (a copied proof cannot be
   redeemed to an attacker — the contract recomputes the merchant
   binding), pool-drain attempts, malicious merchant/snapshot/RPC —
   all against local merchants and the live pool.
   [Test report](docs/test-report-50.md) ·
   [100 scenarios](docs/FEEDBACK-100-SCENARIOS.md) ·
   [stress test](docs/FEEDBACK-STRESS-TEST.md) ·
   [attack test](docs/FEEDBACK-ATTACK-TEST.md)
5. **The anonymity set is real and disclosed.** The pool was seeded
   with 240 tickets from 12 accounts whose secrets I discarded, so
   seed tickets are unspendable by design and only exist to hide
   real spenders. I say so wherever the count is shown.
   [Pool report](docs/pool-report.md)
6. **The normal-payment contrast is honest.** The chain screen's
   left column is three real direct payments of 0.1 XLM from one
   demo wallet to the merchant
   ([`504bc8e2…`](https://stellar.expert/explorer/testnet/tx/504bc8e264f26d805edeceb33cee107a10a270803c1e03c0fe3bc51f8cf4772e)
   and two more), labelled in the UI as direct payments — not x402
   facilitator transactions, because no facilitator trail was faked.
7. **I removed all mock data and documented what I learned.** A
   mock-data audit (fallback values and a seeded screenshot deleted,
   recorded transactions date-labelled) and
   [100 numbered findings](docs/findings.md) from the build, each
   linked to the measurement or transaction behind it.

### Every Stellar feature it uses

| Stellar feature | What ShadowPass does with it | Where |
| --- | --- | --- |
| **Soroban contract** (protocol 30, soroban-sdk 30) | Ticket pool: Poseidon commitments in a depth-20 Merkle tree, roots ring buffer (64), nullifier set, atomic `redeem_batch` | [`contracts/pool/src/lib.rs`](contracts/pool/src/lib.rs) |
| **BN254 host functions (CAP-0074)** | Groth16 pairing check on chain at settlement; the same proof the merchant verified off-chain is verified again by the contract before paying | [`contracts/groth16/src/lib.rs`](contracts/groth16/src/lib.rs) |
| **Poseidon (CAP-0075 + `soroban-poseidon`)** | Merkle hashing and merchant/request binding that match circomlib exactly across Rust, Circom and JavaScript | [`contracts/groth16/src/lib.rs`](contracts/groth16/src/lib.rs), [`packages/client/src/encoding.ts`](packages/client/src/encoding.ts) |
| **Native XLM SAC** | Ticket denomination (0.1 XLM = 1,000,000 stroops) moves by SAC transfer on deposit and payout; USDC is a constructor-config swap | [`contracts/pool/src/lib.rs`](contracts/pool/src/lib.rs), [pool report](docs/pool-report.md) |
| **Contract events + RPC `getEvents`** | Wallets rebuild the Merkle tree from deposit events; a daily published leaf snapshot covers the ~7-day RPC retention window | [`packages/client/src/pool.ts`](packages/client/src/pool.ts), [`scripts/snapshot-leaves.mjs`](scripts/snapshot-leaves.mjs) |
| **RPC simulation** | Read-only pool views (`stats`, `latest_root`, `is_known_root`, `is_spent`) and merchant root/nullifier checks before serving | [`packages/client/src/pool.ts`](packages/client/src/pool.ts), [`packages/server/src/chain.ts`](packages/server/src/chain.ts) |
| **x402 v2 headers** | `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`, CAIP-2 `stellar:testnet`, legacy `X-PAYMENT` accepted; custom `shadow-pass` scheme | [`packages/server/src/middleware.ts`](packages/server/src/middleware.ts), [`packages/client/src/x402.ts`](packages/client/src/x402.ts) |
| **Freighter API** | Optional wallet signing in the web app via `@stellar/freighter-api` — **implemented, not yet click-tested against the real extension**; the built-in demo wallet needs nothing installed | [`apps/web/lib/browser-client.ts`](apps/web/lib/browser-client.ts) |
| **Friendbot** | Demo wallet and seed accounts funded on testnet; production merchant self-funds on boot from a Render-generated seed nobody sees | [`apps/merchant-demo/src/config.ts`](apps/merchant-demo/src/config.ts) |

### Measured

All figures measured on Stellar testnet; dates and sources in the
linked reports. Timings and fees vary slightly per run.

| What | Measured |
| --- | --- |
| Pool (re-checked 2026-12-29) | **2,745 deposited, 496 redeemed, 2,249 nominally unspent** (includes 240 seed + discarded-secret test tickets; effective anonymity set is smaller); denomination 0.1 XLM, depth 20 |
| Proving a ticket spend (depth 20, 5,388 constraints) | **median 2,340ms** in Node (min 2,124 / max 6,374, n=34, 2026-12-17); 2.2–3.0s in the browser |
| Merchant proof verification (off-chain) | **31–64ms** single-request after boot warm-up (first cold production check was 4,994ms; warm-up fixed it); under 24 concurrent pre-proved requests, latency p50 was 3,309ms (2026-12-23 stress) — milliseconds is a single-request figure |
| Settlement batch | up to **3 proofs/tx** (~101.7M simulated instructions at 3, against the 100M cap — measured, so the cap is 3); fees 101,647 stroops (batch of 1) to 282,693 (batch of 3) on 2026-12-17, and 144,545 to 409,930 on 2026-12-21 — ≈0.0094–0.0137 XLM per proof, ≈9.4–13.7% of a 0.1 XLM ticket (network fees move; both measurements dated) |
| Deposit | up to **32 tickets/tx** (Poseidon insert cost); clients chunk larger buys automatically |
| Scenario harnesses | **51/51** (2026-12-17, [report](docs/test-report-50.md)), **100/100** after fixing the 6 findings from a 94/100 first run (2026-12-21, [feedback](docs/FEEDBACK-100-SCENARIOS.md)), **48-case stress test** load/concurrency/privacy (2026-12-23, [feedback](docs/FEEDBACK-STRESS-TEST.md)), **40 attacks: 33 held / 7 documented limits / 0 broke** (2026-12-28, [feedback](docs/FEEDBACK-ATTACK-TEST.md)) |
| Test suites | **47/47** root (`npm test`), **8/8** web, **17/17** pool contract (`cargo test`, in CI) — 72 total |
| Evidence re-check | **25 passed, 0 failed** (2026-12-29; first run 2026-12-18) — [`npm run verify:evidence`](evidence/README.md) re-reads pool, snapshot, recorded txs, merchant and live site from public sources, no keys |
| Leaf snapshot | 2,745 leaves at last refresh (generated 2026-12-29 by the daily Action; re-checked 2026-12-29), root-verified, refreshed daily by GitHub Action — `generatedAt` advances daily even with no new deposits, so freshness proves the Action is alive (bot commit → Vercel deploy proven 2026-12-17) |

### Check it yourself in 90 seconds

1. Open **[shadowpass.govmind.xyz](https://shadowpass.govmind.xyz)**,
   go to Wallet, create the testnet demo wallet (nothing to install)
   and buy 10 tickets — a real deposit into the pool.
2. In Live demo, ask a question. Watch the proof being made in your
   browser, the receipt ("Paid 0.1 XLM with a ticket · payer
   hidden"), and the "What the API saw" panel: **Who paid: Unknown.
   Same person as last time? Can't tell.** Then press "Replay the
   last payment" and watch it get rejected `nullifier_reused`.
3. Open Merchant, press Settle now, and follow the batch
   transaction to stellar.expert. Then What the chain sees: one
   wallet named three times on the left; a deposit, tickets mixed
   together, and a batch payout on the right.
4. Or skip the clicking: `npm run verify:evidence` re-reads every
   headline number from public RPC/Horizon and prints what passed.

### For the judges

Scored on the official criteria — working product 30, innovation 25,
market fit 25, code quality 20:

| Criterion | Where to see it |
| --- | --- |
| **Working product — 30.** Does it build, run and do what the README says? | Live app + production merchant, nothing to install; recorded current-pool deposit → 3 paid questions → settlement batch ([`c5bb138b…`](https://stellar.expert/explorer/testnet/tx/c5bb138b75e49824a365fa5bdcee6e9c5766f15f0c4903244854f5735ca671e0) → [`d37711ca…`](https://stellar.expert/explorer/testnet/tx/d37711ca107387753a2a48b13c01e218879a44dce35ac505470d9c95935b04b1)); 100/100 scenarios, 48/48 stress, 40 attacks 0 broke; `npm run verify:evidence` re-checks the numbers in 90 seconds |
| **Innovation — 25.** New for Stellar, or a real twist? | x402 agent payments are public by default; ShadowPass makes the payment a Groth16 proof instead of a wallet transfer, verified again inside the Soroban pool (BN254 + Poseidon host functions) before payout. A copied proof cannot be front-run to another merchant — tested |
| **Market fit — 25.** Who is it for, would they use it? | AI agents and APIs paying per request where the payer trail itself is sensitive (health, legal, trading data). Client SDK pays 402s from a `fetch` wrapper; server SDK is Express middleware — an API adds anonymous per-request pricing without accounts or API keys |
| **Code quality — 20.** Would another developer trust it? | CI green on every push (contracts + JS + web build), 72 tests, typed SDKs with READMEs, [100 findings](docs/findings.md), evidence script anyone can run, honest limits below including what is unverified (Freighter) |

### How it runs

```mermaid
sequenceDiagram
    participant Agent
    participant API as API (shadowPass middleware)
    participant Pool as Soroban pool
    Agent->>Pool: deposit 0.1 XLM × n (Poseidon commitments)
    Agent->>API: request
    API-->>Agent: 402 PAYMENT-REQUIRED (shadow-pass scheme)
    Agent->>Agent: Groth16 proof "I own an unspent ticket" + nullifier
    Agent->>API: request + PAYMENT-SIGNATURE (proof, no payer address)
    API->>API: verify proof off-chain (~ms), reserve nullifier
    API-->>Agent: answer + PAYMENT-RESPONSE (settlement pending)
    API->>Pool: redeem_batch (≤3 proofs, contract re-verifies)
    Pool-->>API: paid from the pool
```

1. Deposit into the pool and get fixed-value tickets. The contract
   stores only Poseidon commitments in a Merkle tree.
2. An API answers `402 Payment Required` with the `shadow-pass`
   scheme. The agent pays with a zero-knowledge proof plus a
   nullifier that marks the ticket spent without revealing which
   ticket it was. The proof is bound to that merchant and that exact
   request.
3. The API verifies the proof off-chain in milliseconds, reserves
   the nullifier so the same ticket cannot be served twice, and
   answers at once.
4. The API settles proofs in batches on Stellar (at 3 waiting, every
   60s, on boot, or on demand) and is paid from the pool. The
   contract re-verifies each proof and recomputes the merchant hash
   from the redeeming address before paying.

## Pool on testnet

- Contract: [`CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME`](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME) — native XLM SAC, **0.1 XLM/ticket** (1,000,000 stroops), depth 20, deployed 2026-12-17 ([deploy tx](https://stellar.expert/explorer/testnet/tx/e4791720bf4c7933a15a00c2ec438e1a13b30c93ace509a1caeef26babe08d15)). USDC swap is constructor config only; Circle's testnet faucet is manual/reCAPTCHA-only, see [docs/pool-report.md](docs/pool-report.md)
- Seeded: 240 tickets from 12 accounts (seed secrets discarded, unspendable by design; first seed tx [`6371c5bf…`](https://stellar.expert/explorer/testnet/tx/6371c5bf07f94433dbc1d66f5da1db80f0e92aca28ec83a631a79a3fcc184565))
- Leaf snapshot: deposit leaves are published at [`/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json`](https://shadowpass.govmind.xyz/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json) and refreshed daily by a GitHub Action (`npm run snapshot:leaves`). Soroban RPC only retains ~7 days of deposit events, so without this a fresh wallet could no longer rebuild the Merkle tree once the pool's early deposits age out (~2026-12-24); the client loads the snapshot, fetches only newer events, and verifies the rebuilt root against the contract before trusting it.
- Previous pool (0.01 XLM/ticket, 2026-12-16 to 2026-12-17): [`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`](https://stellar.expert/explorer/testnet/contract/CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2) — recorded with its seed/e2e evidence in `deployments/testnet.json` `previousPools`. Tickets bought in the previous pool are **not accepted** by the current merchant; this is testnet, so buy fresh tickets in the new pool. The phase reports are dated history from the previous pool; the test report was rerun against the current pool.
- Historical evidence from the previous pool: deposit 100 tickets [`9fdb0673…`](https://stellar.expert/explorer/testnet/tx/9fdb0673a782a19eec67bab6c7d11c99963571f9e23b186b28b5fed62624a5e8), redeem 1 proof [`0636d0e9…`](https://stellar.expert/explorer/testnet/tx/0636d0e9410cedc1989c2dd41980384f31c79e421ad5141b0a07e965faad494f), redeem batch of 3 [`dd66db7e…`](https://stellar.expert/explorer/testnet/tx/dd66db7ede2e089e80525ddab3356c728c5bb519f5406f498423c28ef41d8734), double-spend rejected by nullifier check
- Spike evidence (2026-12-16): a Groth16/BN254 proof verifies on Stellar testnet — contract [`CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR`](https://stellar.expert/explorer/testnet/contract/CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR), verify tx [`0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348) returning `true` for 10,530 stroops. [docs/spike-report.md](docs/spike-report.md)
- Full evidence, costs and reproduce steps: [docs/pool-report.md](docs/pool-report.md)

## SDKs and the `shadow-pass` x402 scheme

- [`@shadowpass/client`](packages/client) — tickets, Merkle sync from deposit events + leaf snapshot, Groth16 proving, and a `fetch` wrapper that pays `shadow-pass` 402s automatically. Browser-compatible core; Node file store + keypair signer under `@shadowpass/client/node`.
- [`@shadowpass/server`](packages/server) — Express middleware: 402 challenge, off-chain proof verification, nullifier replay protection, persistent proof queue, batched settlement, stats/batches endpoints.
- [`apps/merchant-demo`](apps/merchant-demo) — Private Health AI demo merchant (canned answers, disclaimer on every response). [`examples/agent.ts`](examples/agent.ts) — CLI agent that buys tickets, pays for 3 questions, and settles.

The scheme follows x402 v2 (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` /
`PAYMENT-RESPONSE` headers, `amount` in atomic units, `accepted` echo,
CAIP-2 network `stellar:testnet`; legacy `X-PAYMENT` also accepted).
Deviations inherent to the custom scheme: the payload is a Groth16
proof + public inputs instead of a signed transaction (no payer
address anywhere), settlement is deferred/batched so the response
reports `settlement: "pending"` with a proof hash, and `extra`
carries `{pool, denomination, depth}`. Full details and measured E2E
evidence: [docs/sdk-report.md](docs/sdk-report.md).

## Web app

`apps/web` — landing, Wallet, Live demo, Merchant, What the chain
sees, matching the design mockups with every number real (pool
contract, merchant stats, or your browser wallet). Judges need
nothing installed: the Wallet creates a friendbot-funded testnet demo
wallet in the browser (Freighter signing is implemented but not yet
click-tested against the real extension), buys tickets with a real
deposit, and the live demo proves in-browser, shows what the API
saw, rejects a replayed ticket, and settles a real `redeem_batch`
from the Merchant screen. Evidence and screenshots:
[docs/web-report.md](docs/web-report.md). Deploy: web on Vercel
(`shadowpass.govmind.xyz`), merchant on Render via root `render.yaml`
(generated seed, no pasted secret; auto-settle + boot settle bound the
ephemeral-queue window, keep-alive ping from 2026-12-26) — steps and
caveats in [docs/deploy-report.md](docs/deploy-report.md).

## Privacy model, economics, trusted setup

**Privacy.** The chain sees deposits into a shared pool and batch
payouts to merchants. It does not see which deposit funded which
request: the proof shows membership in the tree, the nullifier shows
only that some ticket is now spent. The merchant sees a valid proof
bound to its own address and the exact request — and nothing about
who sent it or whether the last request was the same agent. What
this does not hide is in [Honest limits](#honest-limits): timing,
network metadata, and a small anonymity set are real.

**Economics.** Settlement costs ≈0.0094 XLM per proof in a batch of
3 (measured 2026-12-17; 0.0137 XLM/proof on 2026-12-21 as network fees
moved), about 9.4–13.7% of a 0.1 XLM ticket. At the
original 0.01 XLM denomination the same fee ate ~90% of the ticket,
which is why I raised the denomination on 2026-12-17. On a 1¢ USDC
ticket the XLM-denominated fee would be a fraction of a cent at
typical XLM prices, but that comparison moves with the XLM price and
I state it as such in [docs/findings.md](docs/findings.md).

**Trusted setup.** Groth16 needs one. Phase 1 is the public Hermez
Powers of Tau (`powersOfTau28_hez_final_14.ptau`, 54 contributions +
beacon; blake2b verified against the snarkjs README and
`powersoftau verify` passed). Phase 2 is one contribution by me for
this hackathon, disclosed in `circuits/artifacts/setup.json`;
production would need a proper multi-party ceremony. (The Phase 1
spike used a locally generated setup, since replaced.)

## Test report (2026-12-17)

I removed all mock/sample data (audit table in the full report:
recorded transactions are labelled with dates, fallback values and a
seeded screenshot are gone, empty/offline states are honest) and ran
51 scenarios with 17 freshly generated testnet wallets/merchants
against the live 0.1 XLM pool — **51/51 passed** (latest rerun
2026-12-17 19:02 Lagos). Scenario #51 is the leaf-snapshot check: a
fresh wallet forced to ignore deposit events older than the
published snapshot (simulating RPC retention aging) buys tickets and
pays the production merchant. Full detail with wallet addresses and
tx links: [docs/test-report-50.md](docs/test-report-50.md)
(machine-readable: [docs/test-50-results.json](docs/test-50-results.json);
file/script names keep "50" for link stability).
Follow-up 2026-12-21: I ran 100 harder scenarios against the submitted
system — 94/100 passed, six findings reported as found; I fixed all six
the same day, redeployed, and the rerun is **100/100** (51-scenario
harness also reran 51/51). Detail and per-finding fixes:
[docs/FEEDBACK-100-SCENARIOS.md](docs/FEEDBACK-100-SCENARIOS.md)
(rerun with `npm run scenarios:100`).
Stress follow-up 2026-12-23: 48 load/concurrency/privacy/adversarial
cases against the submitted system — **46/48** first run (dead-RPC
merchant returned 500 not 503; server README omitted
`validateRequest`; misleading failure errors), all fixed the same
day, rerun **48/48**, documented limits reproduced under load:
[docs/FEEDBACK-STRESS-TEST.md](docs/FEEDBACK-STRESS-TEST.md)
(rerun with `npm run stress:shadowpass`).
Attack follow-up 2026-12-28: 40 adversarial attacks (linkability, forgery, double-spend, front-running/settlement theft, merchant/client abuse) — **33 held, 7 documented limits reproduced, 0 broke**: [docs/FEEDBACK-ATTACK-TEST.md](docs/FEEDBACK-ATTACK-TEST.md) (rerun with `npm run attack:shadowpass`).

| Category | Passed |
| --- | --- |
| Wallet & tickets (buy 1/10/32/33/100, backup, sync, insufficient funds) | 12/12 |
| Payments (402 shape, replay/tamper/wrong-merchant/unknown-root rejection, legacy header, concurrency, CORS, auto-settle) | 20/20 |
| Settlement & chain (batches of 1/2/3, double-settle, atomic bad batch, root/nullifier reads) | 8/8 |
| Crypto & vectors (Poseidon/merchant/request hash vectors, warm-up timing, tampered proof) | 5/5 |
| Production smoke (5 routes, circuit assets, OG/favicon, paid production flow) | 5/5 |
| Tree sync (snapshot) (aged-out RPC window simulated, production ask) | 1/1 |

Measured in the latest rerun (2026-12-17 19:02 Lagos, 51/51):
proving min 2,124ms / median 2,340ms / max 6,374ms (n=34, depth 20);
merchant proof verification 31–64ms after boot warm-up (the first
production check before warm-up took 4,994ms cold); settlement fees
101,647 stroops (batch of 1) to 282,693 stroops (batch of 3).
Existing suites, separately (2026-12-23): `npm test` 47/47, web tests 8/8, pool
cargo tests 17/17. Rerun the 51 with `npm run test:50` (generates
fresh wallets, ~5 minutes, testnet only), or re-check the headline
numbers with `npm run verify:evidence`.

![Terminal output of the 2026-12-17 evening test:50 rerun: all 50 scenarios PASS, ending 50/50 passed](docs/screenshots/test-50-terminal.png)

*Screenshot captured 2026-12-17 from the real `npm run test:50`
terminal output of the earlier 50-scenario rerun (rendered from the
captured log). The harness has since grown to 51 scenarios, so this
capture still shows 50 — dated history, not the latest run. More
captures in the [full report](docs/test-report-50.md#screenshots).*

## Findings

I documented everything I learned building this — brief assumptions
that were wrong, measured costs, deployment traps, privacy limits
and what I would do differently — as 100 numbered, evidence-linked
findings: [docs/findings.md](docs/findings.md).

## Honest limits

- **Anonymity set:** privacy is only as strong as the number of unspent tickets in the pool. On testnet I seed many deposits; I say so.
- **Timing:** depositing and spending a minute later can be linked by timing. Buy ahead.
- **Fixed denominations** are required; mixed amounts would leak.
- **Settlement race:** a ticket shown to two merchants before settlement pays only the first to settle. Acceptable for 0.1 XLM tickets.
- **Demo merchant restart window:** the merchant settles at 3 waiting proofs or every 60s, reserves restored nullifiers on boot and settles restored proofs before serving new paid requests. But on Render's free tier its queue file is in ephemeral `/tmp` and is wiped on restart/redeploy, so proofs served in the ~60s before a wipe can be lost (merchant unpaid; that ticket could in principle be served twice, paid once). A keep-alive ping keeps it awake from 2026-12-26 through judging; a paid Render plan + disk would remove the window — documented in [docs/deploy-report.md](docs/deploy-report.md), not hidden.
- **Root history:** the pool remembers only the last 64 Merkle roots (`ROOTS_HISTORY = 64`, one root pushed per deposit transaction). A proof whose root has been pushed out by 64 later deposit transactions can no longer settle (`UnknownRoot`) — the merchant served the request and never gets paid for that ticket. On testnet merchants settle within seconds, so this needs extreme deposit load to bite; production would keep a larger history (256–1024 roots) and/or settle faster under load. Documented, not changed, for this submission.
- **Network privacy:** ShadowPass hides who *paid*, not your IP address (use Tor or a VPN for that).
- **The trusted setup** was done by me for the hackathon; production needs a proper ceremony.
- **RPC event retention:** deposit events age out of Soroban RPC after ~7 days; cold tree sync then depends on the published leaf snapshot (refreshed daily, root-verified client-side). If the daily snapshot job stopped for over a week, new wallets could not sync until it resumed — existing wallets with a leaf cache would be unaffected.
- **Freighter** signing is implemented but not yet click-tested against the real extension; the built-in demo wallet is the verified path.
- **Load ceilings (measured 2026-12-23):** proving is ~2.4s per request on the payer side and concurrent proving in one SDK process serialises on CPU (12 concurrent: p50 27.1s — run one process per agent); settlement drains ~0.6 proofs/s at 3 proofs/tx, so a merchant serving faster accumulates unsettled exposure; the merchant has no rate limiting (a forged-proof flood still let a valid request through, but a public API needs one). Detail: [stress feedback](docs/FEEDBACK-STRESS-TEST.md).
- **Not audited.** Testnet only, no real funds.
- **The demo API's answers are canned,** not medical advice.

## How to run

```bash
npm install
npm run build
npm test                   # 47 tests: vectors, stores, 402 parsing, real-proof integration
npm run verify:evidence    # re-check headline claims against public RPC/Horizon (no keys)
npm run merchant           # terminal 1: Private Health AI on http://127.0.0.1:4021
npm run agent -- --replay  # terminal 2: buy tickets, ask 3, replay demo, settle
npm run web:dev            # web app on http://localhost:3000
npm run test:50            # 51 scenarios, fresh wallets, ~5 min, testnet only
cargo test --locked        # Soroban contracts (pool, groth16, spike-verify)
```

First run creates gitignored `.local/` keypairs/tickets/queue (mode
600) and friendbot-funds the demo accounts on testnet. Deploy steps
(Vercel web + Render merchant, generated seed, no pasted secret):
[docs/deploy-report.md](docs/deploy-report.md).

## Repository

```
contracts/pool/        Soroban ticket pool (Merkle tree, nullifiers, redeem_batch)
contracts/groth16/     BN254 Groth16 verify + Poseidon (CAP-0074/0075)
contracts/spike-verify/ Phase 1 spike verifier, kept as evidence
circuits/              ticket_spend.circom + public proving artifacts + setup disclosure
packages/client/       @shadowpass/client — tickets, sync, proving, auto-paying fetch
packages/server/       @shadowpass/server — x402 shadow-pass Express middleware
apps/merchant-demo/    Private Health AI demo merchant (canned answers, disclosed)
apps/web/              Next.js landing + Wallet / Live demo / Merchant / Chain screens
examples/agent.ts      CLI agent: buy, ask 3, replay demo, settle
evidence/              verify.mjs — re-checks headline claims from public sources
deployments/           testnet.json — pools, seed, evidence txs, production record
docs/                  phase reports, 51-scenario report, 100 findings, screenshots
scripts/               deploy, seed, snapshot, evidence and test harnesses
test-vectors/          cross-language encoding/Poseidon vectors
.github/workflows/     CI, daily leaf snapshot, merchant keep-alive (from 2026-12-26)
```

Built with Soroban (BN254 + Poseidon host functions, CAP-0074/0075),
Circom/snarkjs (Groth16 over BN254), x402, Next.js. Team GovMind;
I built this alone for Stellar Hacks: Full Orbit.

## License

MIT — see [LICENSE](LICENSE).
