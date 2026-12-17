# ShadowPass

[![CI](https://github.com/cryptolover10k/shadow-pass/actions/workflows/ci.yml/badge.svg)](https://github.com/cryptolover10k/shadow-pass/actions/workflows/ci.yml)

**Pay for any API. Leave no trail.** Anonymous pay-per-request for AI agents and APIs on Stellar testnet: prepaid zero-knowledge tickets, a custom x402 `shadow-pass` scheme, and batched on-chain settlement. I built this for Stellar Hacks: Full Orbit (team GovMind).

> Status: pool contract live on Stellar testnet with seeded anonymity set; client/server SDKs, demo merchant and CLI agent built and proven end to end on testnet (deposit → 3 paid questions → replay rejected → batch settlement). Live demo: https://shadowpass.govmind.xyz (web on Vercel, demo merchant API on Render at https://shadowpass-merchant.onrender.com). See [docs/deploy-report.md](docs/deploy-report.md). Testnet only, not audited, no real funds.

## Try it / read the code

Pay for any API and leave no trail: deposit once for fixed-value tickets,
then pay per request with a zero-knowledge proof — the API is paid, but it
never learns who paid or whether two requests came from the same agent.

**Live app:** https://shadowpass.govmind.xyz ·
**GitHub:** https://github.com/cryptolover10k/shadow-pass
(testnet only; the demo merchant API is at
https://shadowpass-merchant.onrender.com)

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

*Screenshots captured 2026-12-17 from the live site during one real run on
the current 0.1 XLM pool: a fresh browser wallet bought 10 tickets
([deposit tx `80e73203…`](https://stellar.expert/explorer/testnet/tx/80e73203ddc511fe0a2558e48d093e3b8f72c5b6057690461fb0a582ddd6be94)),
asked one question paid with a ticket proof (receipt in shot 1, payer
hidden), then settled that proof from the Merchant screen
([batch tx `56079510…`](https://stellar.expert/explorer/testnet/tx/560795105a50f70b65f1709384d3986a7acebbcc8bc036335ee1fa31cef96fa9),
0.1 XLM earned in shot 2). Shot 3 shows that same session's live batch
alongside the recorded current-pool batch of 3 below. Older dated
screenshots are kept in [docs/web-report.md](docs/web-report.md).*

**Key proof** (current pool, recorded 2026-12-17 against the production
merchant; full record in `deployments/testnet.json`
`currentPoolEvidence`):

Two separate recorded runs on the current pool are cited in this README —
the screenshot session above (deposit
[`80e73203…`](https://stellar.expert/explorer/testnet/tx/80e73203ddc511fe0a2558e48d093e3b8f72c5b6057690461fb0a582ddd6be94),
settlement batch
[`56079510…`](https://stellar.expert/explorer/testnet/tx/560795105a50f70b65f1709384d3986a7acebbcc8bc036335ee1fa31cef96fa9))
and the scripted batch-of-3 run below (deposit
[`c5bb138b…`](https://stellar.expert/explorer/testnet/tx/c5bb138b75e49824a365fa5bdcee6e9c5766f15f0c4903244854f5735ca671e0),
settlement batch
[`d37711ca…`](https://stellar.expert/explorer/testnet/tx/d37711ca107387753a2a48b13c01e218879a44dce35ac505470d9c95935b04b1)).
Both are real; they are different wallets and different batches.

- Deposit of 10 tickets by a fresh wallet:
  [`c5bb138b…`](https://stellar.expert/explorer/testnet/tx/c5bb138b75e49824a365fa5bdcee6e9c5766f15f0c4903244854f5735ca671e0)
- Settlement batch of 3 proofs from that flow, paid from the pool to the
  merchant:
  [`d37711ca…`](https://stellar.expert/explorer/testnet/tx/d37711ca107387753a2a48b13c01e218879a44dce35ac505470d9c95935b04b1)
- Replay rejection: resending a spent ticket's payment is rejected with
  HTTP 402 `nullifier_reused` — there is no transaction for a rejection,
  that is the point; evidence is scenario #17 in the
  [51-scenario test report](docs/test-report-50.md#the-51-scenarios)
  (51/51 passed, rerun 2026-12-17) and the "Replay the last payment"
  button on the live demo.
- Pool contract:
  [`CDP6VC5I…WUABME`](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME)
  (0.1 XLM/ticket, Stellar testnet)

## Pool on testnet

- Contract: [`CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME`](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME) — native XLM SAC, **0.1 XLM/ticket** (1,000,000 stroops), depth 20, deployed 2026-12-17 ([deploy tx](https://stellar.expert/explorer/testnet/tx/e4791720bf4c7933a15a00c2ec438e1a13b30c93ace509a1caeef26babe08d15)). USDC swap is constructor config only; Circle's testnet faucet is manual/reCAPTCHA-only, see [docs/pool-report.md](docs/pool-report.md)
- Seeded: 240 tickets from 12 accounts (seed secrets discarded, unspendable by design; first seed tx [`6371c5bf…`](https://stellar.expert/explorer/testnet/tx/6371c5bf07f94433dbc1d66f5da1db80f0e92aca28ec83a631a79a3fcc184565))
- Previous pool (0.01 XLM/ticket, 2026-12-16 to 2026-12-17): [`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`](https://stellar.expert/explorer/testnet/contract/CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2) — recorded with its seed/e2e evidence in `deployments/testnet.json` `previousPools`. Tickets bought in the previous pool are **not accepted** by the current merchant; this is testnet, so buy fresh tickets in the new pool. The phase reports below are dated history from the previous pool; the test report was rerun against the current pool (see below).
- Historical evidence from the previous pool: deposit 100 tickets [`9fdb0673…`](https://stellar.expert/explorer/testnet/tx/9fdb0673a782a19eec67bab6c7d11c99963571f9e23b186b28b5fed62624a5e8), redeem 1 proof [`0636d0e9…`](https://stellar.expert/explorer/testnet/tx/0636d0e9410cedc1989c2dd41980384f31c79e421ad5141b0a07e965faad494f), redeem batch of 3 [`dd66db7e…`](https://stellar.expert/explorer/testnet/tx/dd66db7ede2e089e80525ddab3356c728c5bb519f5406f498423c28ef41d8734), double-spend rejected by nullifier check
- Leaf snapshot: deposit leaves are published at [`/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json`](https://shadowpass.govmind.xyz/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json) and refreshed daily by a GitHub Action (`npm run snapshot:leaves`). Soroban RPC only retains ~7 days of deposit events, so without this a fresh wallet could no longer rebuild the Merkle tree once the pool's early deposits age out (~2026-12-24); the client loads the snapshot, fetches only newer events, and verifies the rebuilt root against the contract before trusting it.
- Full evidence, costs and reproduce steps: [docs/pool-report.md](docs/pool-report.md)

## How it works

1. Deposit into a pool contract and get fixed-value tickets. The contract stores only Poseidon commitments in a Merkle tree.
2. An API answers `402 Payment Required` with the `shadow-pass` scheme. The agent pays with a zero-knowledge proof — "I own an unspent ticket" — plus a nullifier that marks the ticket spent without revealing which ticket it was.
3. The API verifies the proof off-chain in milliseconds and answers at once.
4. The API settles proofs in batches on Stellar and is paid from the pool.

## SDKs and the `shadow-pass` x402 scheme

- [`@shadowpass/client`](packages/client) — tickets, Merkle sync from deposit events, Groth16 proving, and a `fetch` wrapper that pays `shadow-pass` 402s automatically. Browser-compatible core; Node file store + keypair signer under `@shadowpass/client/node`.
- [`@shadowpass/server`](packages/server) — Express middleware: 402 challenge, off-chain proof verification (~10-15ms measured), nullifier replay protection, persistent proof queue, batched settlement, stats/batches endpoints.
- [`apps/merchant-demo`](apps/merchant-demo) — Private Health AI demo merchant. [`examples/agent.ts`](examples/agent.ts) — CLI agent that buys tickets, pays for 3 questions, and settles.

The scheme follows x402 v2 (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` headers, `amount` in atomic units, `accepted` echo, CAIP-2 network `stellar:testnet`; legacy `X-PAYMENT` also accepted). Deviations inherent to the custom scheme: the payload is a Groth16 proof + public inputs instead of a signed transaction (no payer address anywhere), settlement is deferred/batched so the response reports `settlement: "pending"` with a proof hash, and `extra` carries `{pool, denomination, depth}`. Full details and measured E2E evidence: [docs/sdk-report.md](docs/sdk-report.md).

SDK E2E on testnet: agent deposit of 10 tickets [`80e1e93e…`](https://stellar.expert/explorer/testnet/tx/80e1e93e32e230d58099583e14b921d2f5e644a11aaed7fb42ef500a41be277a), 6 paid questions across two runs (proving 2.3-3.0s each), replayed payment header rejected `nullifier_reused`, settlement batches [`fb0fda07…`](https://stellar.expert/explorer/testnet/tx/fb0fda079e93cac45418e029bdfd3d79fb600b0aa074c72ee1b895f8754508e4) and [`3087a018…`](https://stellar.expert/explorer/testnet/tx/3087a018a801a24377fa14e41b612e618da69b1d7328685dc0917882eb425b1a). Pool stats after that run (2026-12-16): 350 deposits, 10 redeemed.

## Run locally

```bash
npm install
npm run build
npm test                 # unit/integration tests: vectors, stores, 402 parsing, real-proof integration
npm run merchant         # terminal 1: Private Health AI on http://127.0.0.1:4021
npm run agent -- --replay  # terminal 2: buy tickets, ask 3, replay demo, settle
npm run web:dev          # web app on http://localhost:3000
```

First run creates gitignored `.local/` keypairs/tickets/queue (mode 600) and friendbot-funds the demo accounts on testnet.

## Web app

`apps/web` — landing, Wallet, Live demo, Merchant, What the chain sees,
matching the design mockups with every number real (pool contract,
merchant stats, or your browser wallet). Judges need nothing installed:
the Wallet creates a friendbot-funded testnet demo wallet in the browser
(Freighter also supported), buys tickets with a real deposit, and the
live demo proves in-browser (2.2-3.0s measured in headless Chromium),
shows what the API saw, rejects a replayed ticket, and settles a real
`redeem_batch` from the Merchant screen. The chain screen contrasts
three real direct payments (labelled honestly, not x402 facilitator txs)
with the pool deposit + batch payouts. Evidence and screenshots:
[docs/web-report.md](docs/web-report.md). Deploy: web on Vercel
(`shadowpass.govmind.xyz`), merchant on Render via root `render.yaml`
(generated seed, no pasted secret; auto-settle + boot settle bound the
ephemeral-queue window, keep-alive ping from 2026-12-26) — steps and
caveats in [docs/deploy-report.md](docs/deploy-report.md).

## Trusted setup disclosure

Groth16 needs a trusted setup. Phase 1 is the public Hermez Powers of Tau (`powersOfTau28_hez_final_14.ptau`, 54 contributions + beacon; blake2b verified against the snarkjs README and `powersoftau verify` passed). Phase 2 is one contribution by me for this hackathon, disclosed in `circuits/artifacts/setup.json`; production would need a proper multi-party ceremony. (The Phase 1 spike used a locally generated setup, since replaced.)

## Test report (2026-12-17)

I removed all mock/sample data (audit table in the full report: recorded
transactions are now labelled with dates, fallback values and a seeded
screenshot are gone, empty/offline states are honest) and ran 51 scenarios
with 17 freshly generated testnet wallets/merchants against the live
0.1 XLM pool — **51/51 passed** (latest rerun 2026-12-17 19:02 Lagos).
Scenario #51 is the leaf-snapshot check: a fresh wallet forced to ignore
deposit events older than the published snapshot (simulating RPC
retention aging) buys tickets and pays the production merchant. Full
detail with wallet addresses and tx links:
[docs/test-report-50.md](docs/test-report-50.md)
(machine-readable: [docs/test-50-results.json](docs/test-50-results.json);
file/script names keep "50" for link stability).

| Category | Passed |
|---|---|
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
101,647 stroops (batch of 1) to 282,693 stroops (batch of 3). Timings and
fees vary slightly per run. Existing suites, separately: `npm test` 36/36
(including 8 leaf-snapshot unit tests), web tests 7/7, pool cargo tests
17/17. Rerun the 51 with `npm run test:50` (generates fresh wallets,
~5 minutes, testnet only).

![Terminal output of the 2026-12-17 evening test:50 rerun: all 50 scenarios PASS, ending 50/50 passed](docs/screenshots/test-50-terminal.png)

*Screenshot captured 2026-12-17 from the real `npm run test:50` terminal
output of the earlier 50-scenario rerun (rendered from the captured log).
The harness has since grown to 51 scenarios, so this capture still shows
50 — dated history, not the latest run. More captures in the
[full report](docs/test-report-50.md#screenshots).*

## Findings

I documented everything I learned building this — brief assumptions that
were wrong, measured costs (3 proofs per settlement transaction, ~0.008 XLM
fee per proof against the then-0.01 XLM ticket; raised to 0.1 XLM on 2026-12-17), deployment traps, privacy limits
and what I would do differently — as 100 numbered, evidence-linked findings:
[docs/findings.md](docs/findings.md).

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
- **Not audited.** Testnet only.
- **The demo API's answers are canned,** not medical advice.

## Spike evidence

**GO (2026-12-16):** a Groth16/BN254 proof verifies on Stellar testnet — contract [`CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR`](https://stellar.expert/explorer/testnet/contract/CD4WSWDDCZUT63236YOALTAJDPF22GVECVZCI6K6OQ3DB6VYPI5WXDRR), verify tx [`0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348) returning `true` for 10,530 stroops. Full evidence in [docs/spike-report.md](docs/spike-report.md).

## Built with

Soroban (BN254 + Poseidon host functions, CAP-0074/0075), Circom/snarkjs (Groth16 over BN254), x402, Next.js.
