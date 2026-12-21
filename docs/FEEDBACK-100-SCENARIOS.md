# ShadowPass — 100-scenario feedback run

**Date:** 2026-12-21 · **Result: 94/100 scenarios passed,
6 finding(s)** · 27 fresh testnet
wallets/merchants generated · runtime 8.6 min ·
pool `CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME` (0.1 XLM/ticket, testnet) · live web https://shadowpass.govmind.xyz ·
production merchant https://shadowpass-merchant.onrender.com

I ran this on 2026-12-21, after submitting ShadowPass to Stellar Hacks:
Full Orbit (DoraHacks build 55506, under review, deadline 2026-12-29), to
stress the submitted system harder than my 51-scenario run of 2026-12-17
([docs/test-report-50.md](test-report-50.md)) before judging ends. This is
feedback, not a fix pass: I changed no production code or config for this
run, and every failure below is reported as found, with evidence.

Reproduce: `npm run scenarios:100` (builds, then runs
`scripts/scenarios-100.mjs`; secrets land in gitignored
`.local/scenarios100/`, this doc and
`docs/scenarios-100-results.json` are rewritten). Payments and settlement
run against local merchants with generated keys so production stats are
only touched by the labelled production scenarios (#86–#100, of which only
#100 pays). Testnet only, no real funds. Pool went from
713 leaves / 43 redeemed
at the start of the run to 947 / 74
at the end — the growth is this run's own buys and settlements.

## Summary by category

| Category | Passed |
|---|---|
| Wallet & tickets | 18/20 |
| Payments | 28/30 |
| Settlement & chain | 20/20 |
| Crypto & encoding | 15/15 |
| Web & production | 13/15 |

- Proving (Groth16, depth 20, Node): n=34, min 2145ms, median 2463ms, max 6556ms.
- Off-chain verify (merchant-reported): n=2, min 81ms, median 95ms, max 95ms.
- Settlement fees observed (stroops): batch 1: 142460, batch 2: 273225, batch 3: 404010, batch 3: 404009, batch 3: 404010, batch 3: 404010, batch 2: 273226, batch 1: 142460, batch 1: 142460, batch 3: 404010, batch 1: 142460, batch 1: 142460, batch 1: 142460, batch 1: 142460, batch 1: 142460, batch 1: 142460, batch 3: 404310.
- Wallets/merchants generated: merchant-main `GDI7V2…5AXI`, wallet-a `GCMSU6…GJG6`, wallet-b `GB7MCV…GADI`, wallet-c `GCVVUS…KC5J`, wallet-d `GBJHSM…TXDT`, wallet-e `GDE3QP…X3VP`, wallet-f `GAU22I…GCIV`, wallet-unfunded `GCDTBT…W2SJ`, wallet-g `GAQBWR…B5O7`, wallet-h `GBWX2I…UC4R`, wallet-crash `GAQEVF…APBM`, wallet-ghost `GDGNBU…4RVG`, wallet-snap `GAPT5L…Z23L`, wallet-corrupt-snap `GBDDXY…UPMN`, wallet-concurrent-buy `GDNDZR…7HMJ`, merchant-wrong (unfunded, binding only) `GDBWIP…LEY5`, merchant-settle `GAJC7G…DDQQ`, merchant-empty `GDLVRO…CEPB`, merchant-queue-isolation `GADUK7…6FPW`, merchant-auto `GBTCHS…HQCF`, merchant-interval `GBOFME…AEAS`, merchant-boot `GCZFLH…TEXG`, merchant-restart-reserve `GBVSH5…BJWY`, merchant-race-a `GCU4QZ…K23L`, merchant-race-b `GBQIC2…ZNVS`, wallet-live-snap `GBWBIT…54NV`, wallet-prod-flow `GACP3W…I3QK`.

## Findings (failures, by severity)

### [High] #88 — Published leaf snapshot is stale — daily snapshot Action has not landed

- **Expected:** live snapshot generatedAt within 48h of now
- **Actual:** FAILED: snapshot is 78.2h old (generated 2026-12-18T09:36:36.116Z, 482 leaves to ledger 6312588); daily snapshot Action has not landed since then — RPC retention (~7 days) will strand fresh wallets if this continues
- **Recommendation:** Check the snapshot-leaves workflow runs/permissions in GitHub Actions and refresh the snapshot. Fresh-wallet sync still works today (snapshot + newer events, scenario #89), but RPC retains ~7 days of events: if the snapshot stays frozen, cold sync breaks for new judges around 7 days after the snapshot ledger. This is the one to fix before Dec 29.

### [High] #99 — verify:evidence fails from public sources

- **Expected:** evidence/verify.mjs exits 0, all checks pass
- **Actual:** FAILED: exit 1; FAIL  leaf snapshot is fresh (daily Action; RPC retains ~7 days of events) — 3.26 days old
- **Recommendation:** Read the failing check in the scenario evidence; if it is snapshot freshness it is the same root cause as #88. The verify script is linked from the README, so a judge running it today sees a failure.

### [Medium] #19 — Corrupt leaf snapshot bricks tree sync instead of falling back to events

- **Expected:** sync falls back to deposit events and verifies root
- **Actual:** FAILED: synced root 0b7859dfc33d9af23f1d7a51382ab062bad6ea5883331ed21cf58fe17f6407a0 does not match contract latest_root 031e442bcba256deb17c4b8c71b127fd9dfe7f4d054188a2bf8b1e59de365744 and is not a known root (pool has 939 deposits; leaf snapshot has 482 leaves covered to ledger 6312588 (generated 2026-12-18T09:36:36.116Z)). The leaf snapshot does not match the chain; refusing to trust it.
- **Recommendation:** On snapshot root/merge failure, retry event-only sync before throwing (events still cover the window for ~7 days). A bad snapshot file should degrade to slower sync, not a dead wallet.

### [Medium] #20 — Concurrent buyTickets from one wallet do not both land

- **Expected:** 2 parallel buyTickets(5) -> 10 unspent, no lost/pending tickets
- **Actual:** FAILED: outcomes=fulfilled/rejected unspent=5 pending=5 tx 6bc01d9d1fb49a10476981b0ca5c98131e7c262e4eb5b09480431de71763b7b9 (deposit) status NOT_FOUND
- **Recommendation:** Serialize buys per client (mutex around buyTickets) or retry on sequence-number conflict; reconcile pending tickets after a failed chunk so paid deposits are never stranded as pending.

### [Medium] #47 — Empty question burns a ticket: proof is queued before the handler validates the body

- **Expected:** 400 without queueing the proof; ticket remains spendable
- **Actual:** FAILED: proof queued for an empty question: waiting 9 -> 10, validProofs 9 -> 10; client unspent 30 -> 30 (ticket burned at merchant, still shown unspent locally)
- **Recommendation:** Validate the request body before accepting/queueing the proof (middleware hook or merchant-side pre-check), or refund-by-not-queueing when the handler rejects. Until then the client also misleads: it keeps showing the burned ticket as unspent until the next spend attempt hits nullifier_reused.

### [Low] #48 — Oversized body (>1MB) returns 500 instead of 413

- **Expected:** 413 or 402 with JSON error (not a 500)
- **Actual:** FAILED: status 500 content-type=text/html; charset=utf-8 body=<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Error</title>
</head>
<body>
<pre>Error: request body too large<br> &nbsp; &nbsp;at readRa
- **Recommendation:** Catch the body-too-large error in the middleware and return 413 JSON. Also stops a 1MB+ unpaid body from reaching an HTML error page.

## Confirmed known limits (passed as documented, not new findings)

- **Two-merchant race (#69):** one ticket proved separately for two
  merchants is accepted by both before settlement; only the first to
  settle is paid, the second drops with `NullifierAlreadySpent` after
  already serving. Documented in the README; settlement speed is the
  mitigation.
- **Payload-only envelope (#43):** the server accepts a payment payload
  with no `accepted` terms (x402 v1 style). Terms are still enforced
  when present (#38–#41) and the proof binds merchant/request/root, so
  this is compatibility, not a bypass — but a stricter server would
  require `accepted`.
- **Public settle endpoint (#70):** `POST /__shadowpass/settle` is
  unauthenticated by demo design; it can only pay the merchant.
- **Failed buy leaves a pending ticket (#8):** an unfunded buy persists
  the ticket as `pending` before broadcast (crash-safety ordering) and it
  stays pending after rejection. It is unspendable and reconciles only if
  a deposit with that commitment ever lands; the store accumulates one
  dead pending ticket per failed buy.
- **Root ring (#32):** the 64-root history means a queued proof can
  become unredeemable after 64 further deposit transactions. At the
  current deposit rate the published snapshot root was still in the ring,
  so eviction itself was not exercised end-to-end in this run.

## What I did not test

- Freighter click-through in a real browser extension (implemented,
  still unverified — unchanged from submission).
- Browser proving path timing on a phone / low-end device (Node timings
  above; the web demo proves in-browser).
- Mainnet, real funds, USDC denomination, multiple denominations.
- Merchant behaviour under sustained load / many concurrent merchants
  (concurrency here is 2–3 parallel requests).
- Render cold-start timing from a judge's first click (merchant was warm;
  wake-on-page-load + keep-alive from Dec 26 cover this).
- A proper trusted-setup ceremony / audit (hackathon setup, disclosed).
- Mobile viewport rendering (no browser harness in this run; routes and
  assets were checked over HTTP only).

## Recommendations before the Dec 29 deadline

1. **Fix snapshot freshness first if #88/#99 failed** — check the daily
   snapshot Action, refresh the snapshot, re-run `npm run verify:evidence`
   until it is green from public sources. Everything else can wait until
   after judging; a stale snapshot is the only finding with a clock on it.
2. Empty-question ticket burn (#47) and corrupt-snapshot fallback (#19)
   are the next most user-visible; both are small, contained changes —
   but any production change during judging should be weighed against
   the risk of breaking the submitted flow, and re-verified with this
   harness plus `npm run test:50`.
3. The 500-instead-of-402/413 cases (#45, #48) are polish; batch them
   with the next server change.
4. Re-run this harness on Dec 28 housekeeping and compare counts.

## The 100 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
| 1 | Buy 1 ticket(s) (wallet A) | `GCMSU6…GJG6` | 1 deposit tx(s), 1 unspent | 1 unspent in 1 tx(s), fees 437288 stroops | ✅ | 19.1s | [`a3e78b8b…`](https://stellar.expert/explorer/testnet/tx/a3e78b8b837ab87fae0ad6141d8209f814cd0ebd1cf36808f493ceca491cb44f) |
| 2 | Buy 31 ticket(s) (wallet B) | `GB7MCV…GADI` | 1 deposit tx(s), 31 unspent | 31 unspent in 1 tx(s), fees 464890 stroops | ✅ | 9.7s | [`6478805b…`](https://stellar.expert/explorer/testnet/tx/6478805b098da21d3f822eccfb3f100856a53252eb6f8dbd174e7c4dab94ae5a) |
| 3 | Buy 32 ticket(s) (wallet C) | `GCVVUS…KC5J` | 1 deposit tx(s), 32 unspent | 32 unspent in 1 tx(s), fees 466848 stroops | ✅ | 10.1s | [`2e7021aa…`](https://stellar.expert/explorer/testnet/tx/2e7021aa9631e9c7501d1b108d489c33d83906412e7b67ad8301c8947ed9716c) |
| 4 | Buy 33 ticket(s) (wallet D) | `GBJHSM…TXDT` | 2 deposit tx(s), 33 unspent | 33 unspent in 2 tx(s), fees 903216 stroops | ✅ | 14.9s | [`854fd050…`](https://stellar.expert/explorer/testnet/tx/854fd050fc0096c23cd5b3389290b94913e0ef0ca218586857b6ffc359144f59) [`9f370c79…`](https://stellar.expert/explorer/testnet/tx/9f370c799be5687c35ec0c520fe2caac054efbe4a0572259b5279b8633165f7b) |
| 5 | Buy 64 ticket(s) (wallet E) | `GDE3QP…X3VP` | 2 deposit tx(s), 64 unspent | 64 unspent in 2 tx(s), fees 932138 stroops | ✅ | 16.0s | [`c2708830…`](https://stellar.expert/explorer/testnet/tx/c2708830387606f0550abc7df2f820a6701258d9a4eb0d44d24e552278ff0a43) [`00c95f89…`](https://stellar.expert/explorer/testnet/tx/00c95f8973fbbff0894cdd3bea51613c0239ed375d73cdaacc3a72b9c509e245) |
| 6 | Buy 65 ticket(s) (wallet F) | `GAU22I…GCIV` | 3 deposit tx(s), 65 unspent | 65 unspent in 3 tx(s), fees 1369663 stroops | ✅ | 25.1s | [`f957e3cc…`](https://stellar.expert/explorer/testnet/tx/f957e3ccaee0714a7c7c06f1aab06e9bbe488994571a50aff1058cd14a82844b) [`189f6e5e…`](https://stellar.expert/explorer/testnet/tx/189f6e5ef8dafc13622478f70ab00ff20577a036fc561502a66ebb6f92b5f1be) [`26b74e8b…`](https://stellar.expert/explorer/testnet/tx/26b74e8bc7e3895067498c219654c2e906b09f915b87fd4ef249958931a03015) |
| 7 | buyTickets rejects 0 / negative / fractional counts | `GCMSU6…GJG6` | all throw before any deposit, no tickets created | 0:rejected, -1:rejected, 1.5:rejected, NaN:rejected; tickets unchanged (1) | ✅ | 0.0s | — |
| 8 | Unfunded wallet cannot buy (insufficient balance) | `GCDTBT…W2SJ` | buyTickets rejects, 0 unspent tickets activated | rejected (Account not found: GCDTBTA3HKQMKJPDSEW726VQMUO6K725FVV5R37OOOWESR5JI2DLW2SJ); 0 unspent, 1 pending ticket(s) left in store | ✅ | 0.1s | — |
| 9 | Export backup from B, import into fresh wallet G | `GB7MCV…GADI`, `GAQBWR…B5O7` | all 31 tickets imported with leaf indices | imported 31/31, all with leaf indices | ✅ | 7.3s | — |
| 10 | Re-importing the same backup adds nothing | `GAQBWR…B5O7` | added=0, total unchanged (merge by commitment) | added=0, total=31 | ✅ | 0.0s | — |
| 11 | Backup with tampered commitment is rejected | `GAQBWR…B5O7` | integrity check throws, store unchanged | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 12 | Backup with tampered ticket secret is rejected | `GAQBWR…B5O7` | integrity check throws (commitment re-derived from secrets) | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 13 | Backup for a different pool is rejected | `GAQBWR…B5O7` | pool mismatch throws | rejected: backup is for pool CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2, this store is for CDP6VC5IKUSUZHB | ✅ | 0.0s | — |
| 14 | Malformed backups are rejected (bad JSON, wrong format, missing fields) | `GAQBWR…B5O7` | all three throw, store unchanged | 3/3 rejected (Expected property name or '}' in JSON at position 1 (line 1  \| not a shadowpass ticket backup (format/version mismatch) \| ticket backup contains a malformed ticket) | ✅ | 0.0s | — |
| 15 | Spent status survives export/import (spent is terminal) | `GB7MCV…GADI`, `GBWX2I…UC4R` | ticket spent by B imports as spent into a fresh store | 31 imported, exactly the spent ticket is spent | ✅ | 9.6s | — |
| 16 | Pending ticket whose deposit landed reconciles to unspent on sync | `GAQEVF…APBM` | crash-recovery: pending + commitment in leaves -> unspent with leaf index | pending -> unspent at leaf 713 after sync | ✅ | 8.1s | — |
| 17 | Pending ticket with no on-chain leaf stays unspendable | `GDGNBU…4RVG` | sync does not activate it; fetch throws NoTicketsError | stays pending after sync; NoTicketsError on fetch | ✅ | 10.2s | — |
| 18 | Aged-out RPC window: fresh wallet syncs from leaf snapshot only | `GAPT5L…Z23L` | events before snapshot ledger ignored; rebuilt root matches contract | snapshot 482 leaves to ledger 6312588 (generated 2026-12-18T09:36:36.116Z); synced root verified against contract (939 leaves total) | ✅ | 11.0s | — |
| 19 | Corrupt leaf snapshot does not brick tree sync | — | sync falls back to deposit events and verifies root | FAILED: synced root 0b7859dfc33d9af23f1d7a51382ab062bad6ea5883331ed21cf58fe17f6407a0 does not match contract latest_root 031e442bcba256deb17c4b8c71b127fd9dfe7f4d054188a2bf8b1e59de365744 and is not a known root (pool has 939 deposits; leaf snapshot has 482 leaves covered to ledger 6312588 (generated 2026-12-18T09:36:36.116Z)). The leaf snapshot does not match the chain; refusing to trust it. | ❌ | 8.1s | — |
| 20 | Concurrent buys from one wallet both land | — | 2 parallel buyTickets(5) -> 10 unspent, no lost/pending tickets | FAILED: outcomes=fulfilled/rejected unspent=5 pending=5 tx 6bc01d9d1fb49a10476981b0ca5c98131e7c262e4eb5b09480431de71763b7b9 (deposit) status NOT_FOUND | ❌ | 67.5s | — |
| 21 | Unpaid request returns x402 v2 402 challenge | `GDI7V2…5AXI` | 402 + PAYMENT-REQUIRED header + shadow-pass accept for this pool/merchant | 402 v2, amount=1000000, pool/depth/payTo correct | ✅ | 0.0s | — |
| 22 | Client parses v1-style challenge (body JSON, maxAmountRequired) | — | parsePaymentRequired normalizes v1 body to amount | v1 body parsed, amount normalized from maxAmountRequired | ✅ | 0.0s | — |
| 23 | Valid payment: 200 + answer + disclaimer + PAYMENT-RESPONSE | `GDE3QP…X3VP`, `GDI7V2…5AXI` | receipt ticketAccepted, settlement pending, proof hash matches | 200, proof f9dd24c5d579…, prove 2541ms, verify 81ms | ✅ | 3.5s | — |
| 24 | Legacy X-PAYMENT header is accepted | `GDE3QP…X3VP` | 200 via X-PAYMENT (x402 v1 envelope) | 200, header X-PAYMENT | ✅ | 2.8s | — |
| 25 | Replayed payment header is rejected | — | 402 nullifier_reused, reusedBlocked +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 26 | Concurrent replay of one fresh proof: exactly one served | `GDE3QP…X3VP` | parallel identical headers -> one 200, one 402 nullifier_reused | one 200, one 402 nullifier_reused (reservation holds) | ✅ | 2.9s | — |
| 27 | Same proof with tampered body is rejected | — | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 28 | Proof replayed to a different path (query string) is rejected | — | 402 request_hash_mismatch (path+query bound into requestHash) | 402 request_hash_mismatch for /ask?extra=1 | ✅ | 0.0s | — |
| 29 | Proof presented with a different method is not served | — | GET /ask with payment header -> not 200, no answer | GET -> 404, no answer served | ✅ | 0.0s | — |
| 30 | Proof made for a different merchant is rejected | `GDE3QP…X3VP`, `GDBWIP…LEY5` | 402 invalid_proof (merchant binding) | 402 invalid_proof | ✅ | 2.8s | — |
| 31 | Unknown (random) root is rejected | — | 402 unknown_root | 402 unknown_root | ✅ | 3.1s | — |
| 32 | Evicted/old snapshot root is rejected as unknown_root | — | 402 unknown_root for the published snapshot's root once evicted from the 64-root ring | snapshot root 255ec4472bd8… still in 64-root ring (is_known_root=true); proof against it rejected as invalid_proof. Eviction itself not yet reachable at current deposit rate | ✅ | 0.4s | — |
| 33 | Garbage payment header is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 34 | Base64 non-JSON and JSON-without-payload headers are rejected | — | 402 malformed_payment for both | both 402 malformed_payment | ✅ | 0.0s | — |
| 35 | Malformed root hex is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 36 | Malformed nullifier hex is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 37 | Wrong requestHash value is rejected | — | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 38 | Terms mismatch: amount | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 39 | Terms mismatch: payTo | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 40 | Terms mismatch: pool | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 41 | Terms mismatch: network | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 42 | Tampered proof point (pi_a + 1) is rejected | — | 402 invalid_proof | 402 invalid_proof | ✅ | 0.3s | — |
| 43 | Battery ticket still spendable after 12 rejected mutations; no-accepted envelope accepted | `GDE3QP…X3VP` | 200 with payload-only envelope (v1 style, no accepted/resource) | 200 — rejected mutations never consumed the nullifier; server accepts payload without accepted terms | ✅ | 0.3s | — |
| 44 | Concurrent spends from one wallet use distinct tickets | `GDE3QP…X3VP` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 7.7s | — |
| 45 | Malformed proof points are rejected cleanly | — | 402 invalid_proof (not a 500) | 402 invalid_proof | ✅ | 2.6s | — |
| 46 | Unicode question pays and answers | `GDE3QP…X3VP` | 200, disclaimer present | 200 for unicode/emoji question | ✅ | 2.8s | — |
| 47 | Empty question does not consume a ticket | — | 400 without queueing the proof; ticket remains spendable | FAILED: proof queued for an empty question: waiting 9 -> 10, validProofs 9 -> 10; client unspent 30 -> 30 (ticket burned at merchant, still shown unspent locally) | ❌ | 3.0s | — |
| 48 | Oversized body (>1MB) is rejected cleanly | — | 413 or 402 with JSON error (not a 500) | FAILED: status 500 content-type=text/html; charset=utf-8 body=<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Error</title>
</head>
<body>
<pre>Error: request body too large<br> &nbsp; &nbsp;at readRa | ❌ | 0.0s | — |
| 49 | Large-but-legal body (100KB question) pays | `GDE3QP…X3VP` | 200; requestHash binds the full body | 200, prove 2448ms | ✅ | 2.8s | — |
| 50 | Suggested questions + free endpoints carry the disclaimer | `GDI7V2…5AXI` | questions list, canned/not-medical-advice disclaimer on / and /suggested-questions | 6 questions, disclaimers present | ✅ | 0.0s | — |
| 51 | Settle batch of exactly 1 | `GAU22I…GCIV`, `GAJC7G…DDQQ` | 1 proof(s), 1 batch tx, merchant paid 1 x 0.1 XLM | batch of 1, fee 142460 stroops | ✅ | 8.9s | [`d4ade9a2…`](https://stellar.expert/explorer/testnet/tx/d4ade9a2a01607e0199ef2e2bb29327be39adc18d8c2195a11696adf620e6244) |
| 52 | Settle batch of exactly 2 | `GAU22I…GCIV`, `GAJC7G…DDQQ` | 2 proof(s), 1 batch tx, merchant paid 2 x 0.1 XLM | batch of 2, fee 273225 stroops | ✅ | 10.6s | [`09649d0d…`](https://stellar.expert/explorer/testnet/tx/09649d0d97ccb6cf3790e282b05aa81ec25c0e6f792d54a599ab358e3ee33018) |
| 53 | Settle batch of exactly 3 | `GAU22I…GCIV`, `GAJC7G…DDQQ` | 3 proof(s), 1 batch tx, merchant paid 3 x 0.1 XLM | batch of 3, fee 404010 stroops | ✅ | 14.3s | [`8af59416…`](https://stellar.expert/explorer/testnet/tx/8af5941622d7dd4e2cbd2b8aa867eb180479423c1d1380a12d035e98f064e398) |
| 54 | Draining a large queue respects the 3-proof batch cap | `GDI7V2…5AXI` | main merchant queue drains in batches of <=3, waiting 0 | settled 11 in 4 batches (3+3+3+2), earned 1.1 XLM | ✅ | 20.0s | [`d40da09e…`](https://stellar.expert/explorer/testnet/tx/d40da09e25bbc8521ab9a3125b7060d2ac9e6f52fb937ef7f3045f5078b6a1c9) [`4b8c890f…`](https://stellar.expert/explorer/testnet/tx/4b8c890fea8659b30b5b3e78c415743e02847561a87e4081794330870488f903) [`c9485f2f…`](https://stellar.expert/explorer/testnet/tx/c9485f2f73a8cef1caa410271bb09a180231d309a34b4342b0ee568215733109) [`9bfc1b13…`](https://stellar.expert/explorer/testnet/tx/9bfc1b13694e3730b372fbb8b9c9a3063d593d1f79e45edf5d93d200c53a0f5b) |
| 55 | Settle with empty queue is a no-op | `GDLVRO…CEPB` | settled=0, no tx, waiting=0 | settled 0, waiting 0 | ✅ | 5.7s | — |
| 56 | Double-settle of one proof on-chain is rejected | `GAJC7G…DDQQ` | second redeem simulation fails NullifierAlreadySpent (#12) | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 4.8s | [`6f4ad516…`](https://stellar.expert/explorer/testnet/tx/6f4ad5168890719f744a4723981a591aaf86503e1bc9a106db806bdffe4dc783) |
| 57 | Batch containing one bad proof fails atomically | `GAJC7G…DDQQ` | simulation fails; the good nullifier stays unspent on-chain | atomic failure (InvalidProof); good ticket still unspent | ✅ | 3.2s | — |
| 58 | Server settle isolates a bad queued proof and pays the good one | `GADUK7…6FPW` | restart with [bad, good] queue: bad dropped with reason, good settled | boot settle: settled 1, dropped 1 (InvalidProof), waiting 0 | ✅ | 17.4s | [`a01fc57c…`](https://stellar.expert/explorer/testnet/tx/a01fc57cf91f808191abe4de2f6228ac1a29ad7ee4f929074213e795e282226b) |
| 59 | Auto-settle fires at threshold 3 | `GBTCHS…HQCF` | 3 pays settle with no manual trigger | auto-settled 3 proof(s), earned 0.3 XLM | ✅ | 19.3s | [`197377ba…`](https://stellar.expert/explorer/testnet/tx/197377bac0138ea4732e4f0df7cab36ea6a2fc477ee71f4beb5071089ae7c39b) |
| 60 | Interval sweep settles a lone proof | `GBOFME…AEAS` | 1 pay settles via 3s sweep, threshold disabled | sweep settled the lone proof | ✅ | 14.6s | [`610f22ba…`](https://stellar.expert/explorer/testnet/tx/610f22ba5f8489e97f0564471006223876f3dc2a577ed77dc601b54c63a11ac4) |
| 61 | Boot settle pays proofs restored from the queue file | `GCZFLH…TEXG` | restart with 1 queued proof -> settled before new paid requests | restored 1, settled 1, waiting 0 | ✅ | 15.1s | [`87466b8b…`](https://stellar.expert/explorer/testnet/tx/87466b8be25cb03578397ec4fedbc25baf14194eae2f5cf833d2a17b34014987) |
| 62 | Restored nullifier stays reserved after restart (bootSettle off) | `GBVSH5…BJWY` | replay of restored proof -> 402 nullifier_reused; manual settle then pays | replay blocked after restart; manual settle paid the restored proof | ✅ | 15.6s | [`6733d14d…`](https://stellar.expert/explorer/testnet/tx/6733d14d472d3cafd9de0cdbf5b3226960938b9880eb9452740284abbb261d03) |
| 63 | Merchant stats counters move exactly with traffic | `GAJC7G…DDQQ` | one client fetch = requests +2, validProofs +1, waiting +1 | requests 12->14, valid 6->7, waiting 0->1, payer=unknown | ✅ | 9.8s | [`ad3bfccf…`](https://stellar.expert/explorer/testnet/tx/ad3bfccfd5d41264eb25ad85640f19401e888e0a81ce4371d38bfe394a624530) |
| 64 | Batches endpoint amounts match count x denomination | `GAJC7G…DDQQ` | every batch amountStroops == count x 1,000,000, tx hashes present | 4 batches, amounts exact | ✅ | 0.0s | — |
| 65 | Settlement fee for a batch of 3 stays near the measured ~9.4% of ticket value | — | fee < 15% of 0.3 XLM batch value (README measured ~0.0094 XLM/proof) | batch-of-3 fee 404010 stroops = 0.0135 XLM/proof (13.5% of ticket) | ✅ | 0.0s | [`8af59416…`](https://stellar.expert/explorer/testnet/tx/8af5941622d7dd4e2cbd2b8aa867eb180479423c1d1380a12d035e98f064e398) |
| 66 | is_spent answers both ways on-chain | — | settled nullifier true, fresh ticket nullifier false | settled=true, unspent=false | ✅ | 0.3s | — |
| 67 | is_known_root answers both ways on-chain | — | latest root true, random root false | latest 2fcd7086d87d… known, random unknown | ✅ | 0.4s | — |
| 68 | Deposit events paginate to the full leaf set and rebuild the root | — | event leaves == nextLeafIndex; rebuilt root == latest_root | 944 deposits, 69 redeemed, 944 event leaves, root rebuilds exactly | ✅ | 1.4s | — |
| 69 | Two-merchant race: one ticket, two merchants, only first settler paid | `GCU4QZ…K23L`, `GBQIC2…ZNVS` | both accept pre-settlement; first settle pays, second drops (documented limit) | both served the answer; A settled 1, B dropped 1 (NullifierAlreadySpent) — second merchant served for free, as documented | ✅ | 18.6s | [`87d1c411…`](https://stellar.expert/explorer/testnet/tx/87d1c4115cade675fef2e42f452209752dd71759063c2883a38c22c351baf24b) |
| 70 | Public settle endpoint settles, second call is a no-op | `GAJC7G…DDQQ` | POST /__shadowpass/settle -> settled 1, then settled 0 | endpoint settled 1, repeat call settled 0 (unauthenticated by demo design, pays only the merchant) | ✅ | 8.8s | [`de5da46a…`](https://stellar.expert/explorer/testnet/tx/de5da46a33acb1916037f4ab5f1378b4ecf08cd590e16e3f6b864f01212104ae) |
| 71 | Poseidon JS outputs match shared test vectors | — | all vectors exact | 4/4 Poseidon vectors exact | ✅ | 0.0s | — |
| 72 | merchantHash matches shared vectors | — | all vectors exact | 4/4 merchantHash vectors exact | ✅ | 0.0s | — |
| 73 | requestHash matches shared vectors | — | all vectors exact, hex form agrees | 3/3 requestHash vectors exact | ✅ | 0.0s | — |
| 74 | Domain separation: merchant/request/nullifier hashes cannot collide by construction | — | same address bytes hashed under tags 1/2/3 give three distinct values | tags 1/2/3 produce distinct hashes for identical inner values | ✅ | 0.0s | — |
| 75 | Commitment/nullifier derivation: same k, different s | — | same nullifierHash, different commitments; deterministic from secrets | nullifier = Poseidon(k,1) only; commitment binds (k,s); deterministic | ✅ | 0.0s | — |
| 76 | Proof tamper: root public input | — | snarkjs verify returns false | valid proof verifies; tampered public input rejected | ✅ | 0.0s | — |
| 77 | Proof tamper: nullifierHash public input | — | snarkjs verify returns false | valid proof verifies; tampered public input rejected | ✅ | 0.0s | — |
| 78 | Proof tamper: merchantHash public input | — | snarkjs verify returns false | valid proof verifies; tampered public input rejected | ✅ | 0.0s | — |
| 79 | Proof tamper: requestHash public input | — | snarkjs verify returns false | valid proof verifies; tampered public input rejected | ✅ | 0.0s | — |
| 80 | Proof fails under a wrong verification key | — | mutated VK IC -> verify false (or clean throw) | rejected under mutated VK | ✅ | 0.0s | — |
| 81 | Merkle tree matches shared root vectors (incl. empty) | — | all merkle.json roots exact at depth 20 | 6/6 Merkle roots exact (0/1/2/3/5/8 leaves) | ✅ | 0.0s | — |
| 82 | Merkle paths verify for first / middle / last leaf | — | path recomputation reaches the tree root for indices 0, mid, last | paths 0/18/36 verify; index 37 rejected | ✅ | 0.0s | — |
| 83 | be32/fromBe32 round-trip incl. 0 and field-sized values | — | exact round-trip, 64-char lowercase hex | round-trip exact for 0, 1, 255, 2^200+12345 | ✅ | 0.0s | — |
| 84 | Soroban proof encoding shape (G1 64B, G2 128B, swapped pairs) | — | a/c 128 hex chars, b 256 hex chars, b starts with x_c1 | a/c 64B, b 128B, G2 c1-before-c0 as CAP-0074 expects | ✅ | 0.0s | — |
| 85 | proofHash is deterministic and proof-sensitive | — | same proof same hash; tampered proof different hash | stable hash f880ecfbbb46…, changes on tamper | ✅ | 0.0s | — |
| 86 | All 5 production web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 2.4s | — |
| 87 | Landing page carries live pool, price, GitHub and demo-video links | — | HTML contains 0.1 XLM, pool id prefix, github.com/cryptolover10k/shadow-pass, youtu.be link | all present (price, pool, github, video) | ✅ | 0.2s | — |
| 88 | Published leaf snapshot is fresh (<48h, daily Action) | — | live snapshot generatedAt within 48h of now | FAILED: snapshot is 78.2h old (generated 2026-12-18T09:36:36.116Z, 482 leaves to ledger 6312588); daily snapshot Action has not landed since then — RPC retention (~7 days) will strand fresh wallets if this continues | ❌ | 0.3s | — |
| 89 | Live snapshot leaves + newer events rebuild the contract root | `GBWBIT…54NV` | fresh-wallet sync path from the published snapshot verifies | live snapshot (482 leaves, generated 2026-12-18T09:36:36.116Z) + events from ledger 6312588 rebuild a root the contract knows (944 leaves total) | ✅ | 10.7s | — |
| 90 | Production merchant health: ok, current pool, recorded payTo | `GCUJWB…CDTF` | ok=true, pool and payTo match deployments | ok in 447ms, payTo GCUJWB…CDTF, pool CDP6VC…ABME, waiting=0, bootSettling=false | ✅ | 0.4s | — |
| 91 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | denomination 1,000,000 stroops, payer=unknown, counters numeric | requests=0 valid=0 waiting=0 batches=0 earned=0 XLM payer=unknown | ✅ | 0.2s | — |
| 92 | Production 402 challenge: https resource, current terms | `GCUJWB…CDTF` | 402, https resource URL, amount/pool/payTo current | 402, resource=https://shadowpass-merchant.onrender.com/ask, terms current | ✅ | 0.2s | — |
| 93 | Production CORS: web origin allowed, foreign origin not echoed | — | preflight from shadowpass.govmind.xyz echoes origin; evil origin does not get echo | web origin echoed with payment headers; foreign origin gets allow-origin=null | ✅ | 0.7s | — |
| 94 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 2.1s | — |
| 95 | OG image, favicon and PWA manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 1.0s | — |
| 96 | GitHub repo README (raw, logged-out) resolves and names the live app | — | raw README 200, contains shadowpass.govmind.xyz and pool id | raw README 200 (410 lines), live app + pool named | ✅ | 0.7s | — |
| 97 | Recorded chain-evidence tx links in README resolve on stellar.expert | — | first 3 distinct explorer tx links return 200 | d37711ca=200 80e73203=200 56079510=200 | ✅ | 2.3s | — |
| 98 | README headline numbers are dated or still true vs live pool | — | pool-count claim carries a date; denomination/depth claims match contract | README claim 482/42/440 is dated history; live pool 944 deposited, 71 redeemed, 873 unspent | ✅ | 0.5s | — |
| 99 | verify:evidence passes from public sources (no keys) | — | evidence/verify.mjs exits 0, all checks pass | FAILED: exit 1; FAIL  leaf snapshot is fresh (daily Action; RPC retains ~7 days of events) — 3.26 days old | ❌ | 9.8s | — |
| 100 | Production paid flow: fresh wallet syncs, buys 3, pays 3, auto-settles | `GACP3W…I3QK`, `GCUJWB…CDTF` | 3 paid on production merchant, new settlement batch lands | bought 3 (snapshot-synced), paid 3 on production, batches 0 -> 1, lastVerifyMs=95 | ✅ | 30.1s | [`a2d21acb…`](https://stellar.expert/explorer/testnet/tx/a2d21acbfcbf2004b18f761e04a4fd008e3b221c53da7006da68b01106fad3ea) [`62b411ab…`](https://stellar.expert/explorer/testnet/tx/62b411abf88f662991b5aa3c20252ac12f4aa7bb9832bff39b43a0ddad0fd7fd) |

Existing suites are separate from the 100: `npm test` (root
unit/integration), `npm run test -w @shadowpass/web`, pool cargo tests,
and the 51-scenario harness (`npm run test:50`).
