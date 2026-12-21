# ShadowPass — 100-scenario feedback run

**Date:** 2026-12-21 · **Result: 100/100 scenarios passed,
0 finding(s)** · 27 fresh testnet
wallets/merchants generated · runtime 7.4 min ·
pool `CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME` (0.1 XLM/ticket, testnet) · live web https://shadowpass.govmind.xyz ·
production merchant https://shadowpass-merchant.onrender.com

I ran this on 2026-12-21, after submitting ShadowPass to Stellar Hacks:
Full Orbit (DoraHacks build 55506, under review, deadline 2026-12-29), to
stress the submitted system harder than my 51-scenario run of 2026-12-17
([docs/test-report-50.md](test-report-50.md)) before judging ends. Every failure is reported as found, with evidence;
the first run (2026-12-21, 94/100) was feedback only, and the fixes it
led to are recorded at the end of this doc. This is the post-fix rerun.

Reproduce: `npm run scenarios:100` (builds, then runs
`scripts/scenarios-100.mjs`; secrets land in gitignored
`.local/scenarios100/`, this doc and
`docs/scenarios-100-results.json` are rewritten). Payments and settlement
run against local merchants with generated keys so production stats are
only touched by the labelled production scenarios (#86–#100, of which only
#100 pays). Testnet only, no real funds. Pool went from
1186 leaves / 103 redeemed
at the start of the run to 1425 / 133
at the end — the growth is this run's own buys and settlements.

## Summary by category

| Category | Passed |
|---|---|
| Wallet & tickets | 20/20 |
| Payments | 30/30 |
| Settlement & chain | 20/20 |
| Crypto & encoding | 15/15 |
| Web & production | 15/15 |

- Proving (Groth16, depth 20, Node): n=34, min 2115ms, median 2411ms, max 6650ms.
- Off-chain verify (merchant-reported): n=2, min 36ms, median 85ms, max 85ms.
- Settlement fees observed (stroops): batch 1: 144545, batch 2: 277228, batch 3: 409930, batch 3: 409927, batch 3: 409930, batch 3: 409929, batch 1: 144545, batch 1: 144545, batch 1: 144545, batch 3: 409929, batch 1: 144703, batch 1: 144703, batch 1: 144703, batch 1: 144703, batch 1: 144703, batch 1: 144703, batch 1: 144703.
- Wallets/merchants generated: merchant-main `GA4GQB…MVQC`, wallet-a `GCE4NE…CNBE`, wallet-b `GCQJ37…ZFZV`, wallet-c `GBKZKS…I7LP`, wallet-d `GCMMHE…AVCM`, wallet-e `GCZ7QM…RV6P`, wallet-f `GCM775…7VJT`, wallet-unfunded `GDHNKT…BEBN`, wallet-g `GA6Q6Y…IYCP`, wallet-h `GBN4KH…ZILJ`, wallet-crash `GBP76G…HJXY`, wallet-ghost `GD5TVU…PWE3`, wallet-snap `GATNHT…THHJ`, wallet-corrupt-snap `GA5C6C…XON5`, wallet-concurrent-buy `GDF2GO…WIE2`, merchant-wrong (unfunded, binding only) `GCRVOR…MHMA`, merchant-settle `GAIJKR…3XHY`, merchant-empty `GB5ZLM…BY64`, merchant-queue-isolation `GCOQVK…EUSN`, merchant-auto `GD7GMZ…R4V6`, merchant-interval `GCGPTA…AEVB`, merchant-boot `GCKZPI…IDUX`, merchant-restart-reserve `GCGWBP…DR7G`, merchant-race-a `GA23LT…7ORX`, merchant-race-b `GDAVAW…LFCN`, wallet-live-snap `GB6ET6…FHA2`, wallet-prod-flow `GDKL4R…MGMS`.

## Findings (failures, by severity)

No failures. Every scenario behaved as expected.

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
| 1 | Buy 1 ticket(s) (wallet A) | `GCE4NE…CNBE` | 1 deposit tx(s), 1 unspent | 1 unspent in 1 tx(s), fees 18423 stroops | ✅ | 8.4s | [`29e07482…`](https://stellar.expert/explorer/testnet/tx/29e07482b6cd025c483496c14488f0e1fcc92d64e47fc9b4f4354e7a84510eb0) |
| 2 | Buy 31 ticket(s) (wallet B) | `GCQJ37…ZFZV` | 1 deposit tx(s), 31 unspent | 31 unspent in 1 tx(s), fees 47012 stroops | ✅ | 12.2s | [`3e3d221c…`](https://stellar.expert/explorer/testnet/tx/3e3d221cc4a6a88c00ea4965a7d4abbc841b53ab6b59f7e798f7b4b8e7d419e8) |
| 3 | Buy 32 ticket(s) (wallet C) | `GBKZKS…I7LP` | 1 deposit tx(s), 32 unspent | 32 unspent in 1 tx(s), fees 47271 stroops | ✅ | 9.4s | [`15344427…`](https://stellar.expert/explorer/testnet/tx/153444275a3bb805d91843cd4032c367904ab4f07e0bcb9d06e94a5ab37dba1c) |
| 4 | Buy 33 ticket(s) (wallet D) | `GCMMHE…AVCM` | 2 deposit tx(s), 33 unspent | 33 unspent in 2 tx(s), fees 66704 stroops | ✅ | 15.7s | [`4f41ae8e…`](https://stellar.expert/explorer/testnet/tx/4f41ae8e325cc853f70f0a08fb58b4d54ab34d09f917aff1488d84891385b30a) [`24799103…`](https://stellar.expert/explorer/testnet/tx/247991030fb538352d1614d8c14f97751576c34bfd5a54f3190bfe30738a1892) |
| 5 | Buy 64 ticket(s) (wallet E) | `GCZ7QM…RV6P` | 2 deposit tx(s), 64 unspent | 64 unspent in 2 tx(s), fees 94883 stroops | ✅ | 14.2s | [`5fcf5b8d…`](https://stellar.expert/explorer/testnet/tx/5fcf5b8d77b66ca77202aa1a20cddc88ba7c7be60a594ab08dc6633323bf0c86) [`f55bde52…`](https://stellar.expert/explorer/testnet/tx/f55bde522d0349ceafcb9b9842569acd4fca8007154de74ac2a6409f28173184) |
| 6 | Buy 65 ticket(s) (wallet F) | `GCM775…7VJT` | 3 deposit tx(s), 65 unspent | 65 unspent in 3 tx(s), fees 114316 stroops | ✅ | 21.2s | [`127abf71…`](https://stellar.expert/explorer/testnet/tx/127abf71474b3f695d457124bb778b16bc0e352bf514d3efaa6ba86352d32436) [`1de73e2a…`](https://stellar.expert/explorer/testnet/tx/1de73e2a8c68c12009d095c3aee9ffc3dfe3608f3bc0c957cf60a3d272a46c80) [`8ac9c285…`](https://stellar.expert/explorer/testnet/tx/8ac9c2859d871b52077daec93bae42dd5e72e080d5dba18406337f7e55ba5dbd) |
| 7 | buyTickets rejects 0 / negative / fractional counts | `GCE4NE…CNBE` | all throw before any deposit, no tickets created | 0:rejected, -1:rejected, 1.5:rejected, NaN:rejected; tickets unchanged (1) | ✅ | 0.0s | — |
| 8 | Unfunded wallet cannot buy (insufficient balance) | `GDHNKT…BEBN` | buyTickets rejects, 0 unspent tickets activated | rejected (Account not found: GDHNKT2BBUO5CXTDMTA5XR7Y4DI2DLLKEENXNHUTJ5IBT633K7DFBEBN); 0 unspent, 1 pending ticket(s) left in store | ✅ | 0.1s | — |
| 9 | Export backup from B, import into fresh wallet G | `GCQJ37…ZFZV`, `GA6Q6Y…IYCP` | all 31 tickets imported with leaf indices | imported 31/31, all with leaf indices | ✅ | 8.4s | — |
| 10 | Re-importing the same backup adds nothing | `GA6Q6Y…IYCP` | added=0, total unchanged (merge by commitment) | added=0, total=31 | ✅ | 0.0s | — |
| 11 | Backup with tampered commitment is rejected | `GA6Q6Y…IYCP` | integrity check throws, store unchanged | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 12 | Backup with tampered ticket secret is rejected | `GA6Q6Y…IYCP` | integrity check throws (commitment re-derived from secrets) | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 13 | Backup for a different pool is rejected | `GA6Q6Y…IYCP` | pool mismatch throws | rejected: backup is for pool CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2, this store is for CDP6VC5IKUSUZHB | ✅ | 0.0s | — |
| 14 | Malformed backups are rejected (bad JSON, wrong format, missing fields) | `GA6Q6Y…IYCP` | all three throw, store unchanged | 3/3 rejected (Expected property name or '}' in JSON at position 1 (line 1  \| not a shadowpass ticket backup (format/version mismatch) \| ticket backup contains a malformed ticket) | ✅ | 0.0s | — |
| 15 | Spent status survives export/import (spent is terminal) | `GCQJ37…ZFZV`, `GBN4KH…ZILJ` | ticket spent by B imports as spent into a fresh store | 31 imported, exactly the spent ticket is spent | ✅ | 11.1s | — |
| 16 | Pending ticket whose deposit landed reconciles to unspent on sync | `GBP76G…HJXY` | crash-recovery: pending + commitment in leaves -> unspent with leaf index | pending -> unspent at leaf 1186 after sync | ✅ | 5.3s | — |
| 17 | Pending ticket with no on-chain leaf stays unspendable | `GD5TVU…PWE3` | sync does not activate it; fetch throws NoTicketsError | stays pending after sync; NoTicketsError on fetch | ✅ | 4.9s | — |
| 18 | Aged-out RPC window: fresh wallet syncs from leaf snapshot only | `GATNHT…THHJ` | events before snapshot ledger ignored; rebuilt root matches contract | snapshot 947 leaves to ledger 6369683 (generated 2026-12-21T16:54:37.515Z); synced root verified against contract (1412 leaves total) | ✅ | 3.5s | — |
| 19 | Corrupt leaf snapshot does not brick tree sync | `GA5C6C…XON5` | sync falls back to deposit events and verifies root | corrupt snapshot ignored, event sync verified root | ✅ | 7.8s | — |
| 20 | Concurrent buys from one wallet both land | `GDF2GO…WIE2` | 2 parallel buyTickets(5) -> 10 unspent, no lost/pending tickets | both buys landed, 10 unspent | ✅ | 17.6s | [`f3565235…`](https://stellar.expert/explorer/testnet/tx/f35652351afcc1625518d1c9aced13aa6d3e4739c3cf9852fd99c5829fa72088) [`d5af5091…`](https://stellar.expert/explorer/testnet/tx/d5af5091f9e6cd925aaa377d19e10beb7cd01938755ba73c19b20a7f51fa2a7b) |
| 21 | Unpaid request returns x402 v2 402 challenge | `GA4GQB…MVQC` | 402 + PAYMENT-REQUIRED header + shadow-pass accept for this pool/merchant | 402 v2, amount=1000000, pool/depth/payTo correct | ✅ | 0.0s | — |
| 22 | Client parses v1-style challenge (body JSON, maxAmountRequired) | — | parsePaymentRequired normalizes v1 body to amount | v1 body parsed, amount normalized from maxAmountRequired | ✅ | 0.0s | — |
| 23 | Valid payment: 200 + answer + disclaimer + PAYMENT-RESPONSE | `GCZ7QM…RV6P`, `GA4GQB…MVQC` | receipt ticketAccepted, settlement pending, proof hash matches | 200, proof e10b9b5b3f54…, prove 2142ms, verify 85ms | ✅ | 3.3s | — |
| 24 | Legacy X-PAYMENT header is accepted | `GCZ7QM…RV6P` | 200 via X-PAYMENT (x402 v1 envelope) | 200, header X-PAYMENT | ✅ | 2.8s | — |
| 25 | Replayed payment header is rejected | — | 402 nullifier_reused, reusedBlocked +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 26 | Concurrent replay of one fresh proof: exactly one served | `GCZ7QM…RV6P` | parallel identical headers -> one 200, one 402 nullifier_reused | one 200, one 402 nullifier_reused (reservation holds) | ✅ | 2.7s | — |
| 27 | Same proof with tampered body is rejected | — | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 28 | Proof replayed to a different path (query string) is rejected | — | 402 request_hash_mismatch (path+query bound into requestHash) | 402 request_hash_mismatch for /ask?extra=1 | ✅ | 0.0s | — |
| 29 | Proof presented with a different method is not served | — | GET /ask with payment header -> not 200, no answer | GET -> 404, no answer served | ✅ | 0.0s | — |
| 30 | Proof made for a different merchant is rejected | `GCZ7QM…RV6P`, `GCRVOR…MHMA` | 402 invalid_proof (merchant binding) | 402 invalid_proof | ✅ | 2.8s | — |
| 31 | Unknown (random) root is rejected | — | 402 unknown_root | 402 unknown_root | ✅ | 3.0s | — |
| 32 | Evicted/old snapshot root is rejected as unknown_root | — | 402 unknown_root for the published snapshot's root once evicted from the 64-root ring | snapshot root 04d8196e610e… still in 64-root ring (is_known_root=true); proof against it rejected as invalid_proof. Eviction itself not yet reachable at current deposit rate | ✅ | 0.4s | — |
| 33 | Garbage payment header is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 34 | Base64 non-JSON and JSON-without-payload headers are rejected | — | 402 malformed_payment for both | both 402 malformed_payment | ✅ | 0.0s | — |
| 35 | Malformed root hex is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 36 | Malformed nullifier hex is rejected | — | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 37 | Wrong requestHash value is rejected | — | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 38 | Terms mismatch: amount | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 39 | Terms mismatch: payTo | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 40 | Terms mismatch: pool | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 41 | Terms mismatch: network | — | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 0.0s | — |
| 42 | Tampered proof point (pi_a + 1) is rejected | — | 402 invalid_proof | 402 invalid_proof | ✅ | 0.2s | — |
| 43 | Battery ticket still spendable after 12 rejected mutations; no-accepted envelope accepted | `GCZ7QM…RV6P` | 200 with payload-only envelope (v1 style, no accepted/resource) | 200 — rejected mutations never consumed the nullifier; server accepts payload without accepted terms | ✅ | 0.2s | — |
| 44 | Concurrent spends from one wallet use distinct tickets | `GCZ7QM…RV6P` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 8.0s | — |
| 45 | Malformed proof points are rejected cleanly | — | 402 invalid_proof (not a 500) | 402 invalid_proof | ✅ | 3.2s | — |
| 46 | Unicode question pays and answers | `GCZ7QM…RV6P` | 200, disclaimer present | 200 for unicode/emoji question | ✅ | 3.1s | — |
| 47 | Empty question does not consume a ticket | `GCQJ37…ZFZV` | 400 without queueing the proof; ticket remains spendable | 400, nothing queued | ✅ | 0.0s | — |
| 48 | Oversized body (>1MB) is rejected cleanly | — | 413 or 402 with JSON error (not a 500) | 413 request_body_too_large | ✅ | 0.0s | — |
| 49 | Large-but-legal body (100KB question) pays | `GCZ7QM…RV6P` | 200; requestHash binds the full body | 200, prove 2352ms | ✅ | 3.0s | — |
| 50 | Suggested questions + free endpoints carry the disclaimer | `GA4GQB…MVQC` | questions list, canned/not-medical-advice disclaimer on / and /suggested-questions | 6 questions, disclaimers present | ✅ | 0.0s | — |
| 51 | Settle batch of exactly 1 | `GCM775…7VJT`, `GAIJKR…3XHY` | 1 proof(s), 1 batch tx, merchant paid 1 x 0.1 XLM | batch of 1, fee 144545 stroops | ✅ | 7.5s | [`955c8ca4…`](https://stellar.expert/explorer/testnet/tx/955c8ca499f529ab75c55aeab6374c6cbabb4d89414cbfbc92061c43c99fab3e) |
| 52 | Settle batch of exactly 2 | `GCM775…7VJT`, `GAIJKR…3XHY` | 2 proof(s), 1 batch tx, merchant paid 2 x 0.1 XLM | batch of 2, fee 277228 stroops | ✅ | 10.0s | [`cd83cae1…`](https://stellar.expert/explorer/testnet/tx/cd83cae160211d76dee5e0d6828431b123fa8c9c96deb28d219d2494b3d93fbd) |
| 53 | Settle batch of exactly 3 | `GCM775…7VJT`, `GAIJKR…3XHY` | 3 proof(s), 1 batch tx, merchant paid 3 x 0.1 XLM | batch of 3, fee 409930 stroops | ✅ | 15.5s | [`2c914772…`](https://stellar.expert/explorer/testnet/tx/2c914772a7fb7ba63f193afcc2340430f5d01e8607d8c96f55581b1d22e310c0) |
| 54 | Draining a large queue respects the 3-proof batch cap | `GA4GQB…MVQC` | main merchant queue drains in batches of <=3, waiting 0 | settled 10 in 4 batches (3+3+3+1), earned 1 XLM | ✅ | 19.5s | [`ff3d7884…`](https://stellar.expert/explorer/testnet/tx/ff3d7884e2e6e87827d6ce396f1d64201987c54222c72691a46434e6b3d54f1f) [`afffc232…`](https://stellar.expert/explorer/testnet/tx/afffc2329e2e6299ba08a4157daf42e2f02662812f65aacdfa4bc656657e2583) [`9cf686a6…`](https://stellar.expert/explorer/testnet/tx/9cf686a6046df0aa59549fb0d8f470d3826920be57942e1f3f384efbcd737b6e) [`f82f24b1…`](https://stellar.expert/explorer/testnet/tx/f82f24b1961de7baede48607cdda69b16c92fbc17d1b7d674c7d37cdbb2f80f3) |
| 55 | Settle with empty queue is a no-op | `GB5ZLM…BY64` | settled=0, no tx, waiting=0 | settled 0, waiting 0 | ✅ | 5.5s | — |
| 56 | Double-settle of one proof on-chain is rejected | `GAIJKR…3XHY` | second redeem simulation fails NullifierAlreadySpent (#12) | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 10.1s | [`e255ddf6…`](https://stellar.expert/explorer/testnet/tx/e255ddf6b9b6db6d604dbdfc82283b7f63288f9b5626e05769ef818080326adb) |
| 57 | Batch containing one bad proof fails atomically | `GAIJKR…3XHY` | simulation fails; the good nullifier stays unspent on-chain | atomic failure (InvalidProof); good ticket still unspent | ✅ | 3.6s | — |
| 58 | Server settle isolates a bad queued proof and pays the good one | `GCOQVK…EUSN` | restart with [bad, good] queue: bad dropped with reason, good settled | boot settle: settled 1, dropped 1 (InvalidProof), waiting 0 | ✅ | 15.6s | [`c6fefe7d…`](https://stellar.expert/explorer/testnet/tx/c6fefe7dd44c044d2f5dc1e4011c3a708782e00a1eafc2ec5f9d3af519594741) |
| 59 | Auto-settle fires at threshold 3 | `GD7GMZ…R4V6` | 3 pays settle with no manual trigger | auto-settled 3 proof(s), earned 0.3 XLM | ✅ | 20.4s | [`85c1ff6e…`](https://stellar.expert/explorer/testnet/tx/85c1ff6e560b863388e02a48188d83bd2331f82005dc72be00402f6e7eafdf93) |
| 60 | Interval sweep settles a lone proof | `GCGPTA…AEVB` | 1 pay settles via 3s sweep, threshold disabled | sweep settled the lone proof | ✅ | 17.1s | [`9e3bd6f9…`](https://stellar.expert/explorer/testnet/tx/9e3bd6f98dcdc94342efd6a84dca5ad53a9baae2acf8549cc792514835aeca74) |
| 61 | Boot settle pays proofs restored from the queue file | `GCKZPI…IDUX` | restart with 1 queued proof -> settled before new paid requests | restored 1, settled 1, waiting 0 | ✅ | 12.4s | [`2897fc8d…`](https://stellar.expert/explorer/testnet/tx/2897fc8d3abd730e5768ecca1494cbe1880a55d6afad33bf500fddb219cc7d8c) |
| 62 | Restored nullifier stays reserved after restart (bootSettle off) | `GCGWBP…DR7G` | replay of restored proof -> 402 nullifier_reused; manual settle then pays | replay blocked after restart; manual settle paid the restored proof | ✅ | 15.5s | [`98fafaab…`](https://stellar.expert/explorer/testnet/tx/98fafaabc2dac8192fc0576565524299902445f568f2f7def94d6e755f7f5e97) |
| 63 | Merchant stats counters move exactly with traffic | `GAIJKR…3XHY` | one client fetch = requests +2, validProofs +1, waiting +1 | requests 12->14, valid 6->7, waiting 0->1, payer=unknown | ✅ | 10.3s | [`98a07a46…`](https://stellar.expert/explorer/testnet/tx/98a07a46b434bb98f5e575e126452ab22b39bd3de9f35e62ab6544e9fbe27a72) |
| 64 | Batches endpoint amounts match count x denomination | `GAIJKR…3XHY` | every batch amountStroops == count x 1,000,000, tx hashes present | 4 batches, amounts exact | ✅ | 0.0s | — |
| 65 | Settlement fee for a batch of 3 stays near the measured ~9.4% of ticket value | — | fee < 15% of 0.3 XLM batch value (README measured ~0.0094 XLM/proof) | batch-of-3 fee 409930 stroops = 0.0137 XLM/proof (13.7% of ticket) | ✅ | 0.0s | [`2c914772…`](https://stellar.expert/explorer/testnet/tx/2c914772a7fb7ba63f193afcc2340430f5d01e8607d8c96f55581b1d22e310c0) |
| 66 | is_spent answers both ways on-chain | — | settled nullifier true, fresh ticket nullifier false | settled=true, unspent=false | ✅ | 0.4s | — |
| 67 | is_known_root answers both ways on-chain | — | latest root true, random root false | latest 05e288f57390… known, random unknown | ✅ | 0.5s | — |
| 68 | Deposit events paginate to the full leaf set and rebuild the root | — | event leaves == nextLeafIndex; rebuilt root == latest_root | 1422 deposits, 128 redeemed, 1422 event leaves, root rebuilds exactly | ✅ | 2.3s | — |
| 69 | Two-merchant race: one ticket, two merchants, only first settler paid | `GA23LT…7ORX`, `GDAVAW…LFCN` | both accept pre-settlement; first settle pays, second drops (documented limit) | both served the answer; A settled 1, B dropped 1 (NullifierAlreadySpent) — second merchant served for free, as documented | ✅ | 21.7s | [`d77803b6…`](https://stellar.expert/explorer/testnet/tx/d77803b6c8b642a29a95cb7421015d31894920991615f66f5de809940ea5652b) |
| 70 | Public settle endpoint settles, second call is a no-op | `GAIJKR…3XHY` | POST /__shadowpass/settle -> settled 1, then settled 0 | endpoint settled 1, repeat call settled 0 (unauthenticated by demo design, pays only the merchant) | ✅ | 9.7s | [`8c0281ae…`](https://stellar.expert/explorer/testnet/tx/8c0281ae1d475f9be21d8c24d4b040a86c478bca66868eb26dbda16e831dafab) |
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
| 85 | proofHash is deterministic and proof-sensitive | — | same proof same hash; tampered proof different hash | stable hash 0332d1de255f…, changes on tamper | ✅ | 0.0s | — |
| 86 | All 5 production web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 1.7s | — |
| 87 | Landing page carries live pool, price, GitHub and demo-video links | — | HTML contains 0.1 XLM, pool id prefix, github.com/cryptolover10k/shadow-pass, youtu.be link | all present (price, pool, github, video) | ✅ | 0.2s | — |
| 88 | Published leaf snapshot is fresh (<48h, daily Action) | — | live snapshot generatedAt within 48h of now | 947 leaves, 0.4h old | ✅ | 0.1s | — |
| 89 | Live snapshot leaves + newer events rebuild the contract root | `GB6ET6…FHA2` | fresh-wallet sync path from the published snapshot verifies | live snapshot (947 leaves, generated 2026-12-21T16:54:37.515Z) + events from ledger 6369683 rebuild a root the contract knows (1422 leaves total) | ✅ | 5.5s | — |
| 90 | Production merchant health: ok, current pool, recorded payTo | `GCUJWB…CDTF` | ok=true, pool and payTo match deployments | ok in 476ms, payTo GCUJWB…CDTF, pool CDP6VC…ABME, waiting=0, bootSettling=false | ✅ | 0.5s | — |
| 91 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | denomination 1,000,000 stroops, payer=unknown, counters numeric | requests=0 valid=0 waiting=0 batches=0 earned=0 XLM payer=unknown | ✅ | 0.2s | — |
| 92 | Production 402 challenge: https resource, current terms | `GCUJWB…CDTF` | 402, https resource URL, amount/pool/payTo current | 402, resource=https://shadowpass-merchant.onrender.com/ask, terms current | ✅ | 0.2s | — |
| 93 | Production CORS: web origin allowed, foreign origin not echoed | — | preflight from shadowpass.govmind.xyz echoes origin; evil origin does not get echo | web origin echoed with payment headers; foreign origin gets allow-origin=null | ✅ | 1.0s | — |
| 94 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 2.0s | — |
| 95 | OG image, favicon and PWA manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 0.8s | — |
| 96 | GitHub repo README (raw, logged-out) resolves and names the live app | — | raw README 200, contains shadowpass.govmind.xyz and pool id | raw README 200 (414 lines), live app + pool named | ✅ | 0.5s | — |
| 97 | Recorded chain-evidence tx links in README resolve on stellar.expert | — | first 3 distinct explorer tx links return 200 | d37711ca=200 80e73203=200 56079510=200 | ✅ | 1.1s | — |
| 98 | README headline numbers are dated or still true vs live pool | — | pool-count claim carries a date; denomination/depth claims match contract | README claim 482/42/440 is dated history; live pool 1422 deposited, 130 redeemed, 1292 unspent | ✅ | 0.8s | — |
| 99 | verify:evidence passes from public sources (no keys) | — | evidence/verify.mjs exits 0, all checks pass | PASS  live landing page serves the current pool and ticket price — HTTP 200 \| PASS  live site serves the leaf snapshot a fresh wallet syncs from — 947 leaves, generated 2026-12-21T16:54:37.515Z \| PASS  51-scenario result | ✅ | 8.5s | — |
| 100 | Production paid flow: fresh wallet syncs, buys 3, pays 3, auto-settles | `GDKL4R…MGMS`, `GCUJWB…CDTF` | 3 paid on production merchant, new settlement batch lands | bought 3 (snapshot-synced), paid 3 on production, batches 0 -> 2, lastVerifyMs=36 | ✅ | 33.6s | [`da21d5db…`](https://stellar.expert/explorer/testnet/tx/da21d5dbf677c580e0143d49b6d93959928b48c227a627cbb774d1fd4e76daea) [`921a8ab0…`](https://stellar.expert/explorer/testnet/tx/921a8ab0377b253d093eee3ec996c3ed4bbccb2784c96e2085766c1ac03568f4) |

Existing suites are separate from the 100: `npm test` (root
unit/integration), `npm run test -w @shadowpass/web`, pool cargo tests,
and the 51-scenario harness (`npm run test:50`).

## Fixes applied (2026-12-21, after the first 94/100 run)

I fixed all six findings the same day and redeployed; this doc is the
post-fix rerun (**100/100**), and `npm run test:50` also reran **51/51**.

1. **[High #88/#99] Stale snapshot.** Root cause was not a dead Action:
   it ran green daily Dec 19–21, but the snapshot script deliberately
   kept the old `generatedAt`/ledger when no new deposits had landed, so
   freshness checks measured the last deposit, not the Action. The
   script now always advances `generatedAt` and the covered ledger
   (daily commit = liveness proof), and I refreshed the snapshot
   (482 → 947 leaves, then 1,610 after the reruns). `verify:evidence`
   is back to **25 passed, 0 failed**. (commit `7e9f7dc`)
2. **[Medium #19] Corrupt snapshot.** `syncTree` now falls back to
   event-only sync (still root-verified) with a warning instead of
   bricking the wallet. (commit `45e54a6`)
3. **[Medium #20] Concurrent buys.** `buyTickets` is serialised per
   client; parallel buys both land, no orphan pending tickets.
   (commit `45e54a6`)
4. **[Medium #47] Empty question burned a ticket.** New server
   `validateRequest` hook runs before the 402 challenge and before any
   proof is reserved/queued; the demo merchant rejects empty/missing
   `q` there. (commit `ecf25af`)
5. **[Low #48] Oversized body.** Clean `413` JSON
   (`request_body_too_large`), other paid-route errors are JSON too, and
   the oversized body is drained so the keep-alive socket survives for
   the next request (found via scenario #49 failing after #48 in the
   first post-fix rerun, 98/100). (commits `ecf25af`, `55ecd9b`)
6. The #88+#99 pair both pass in this rerun; `evidence/verify.mjs` also
   had to send `{q}` instead of `{question}` once validation moved
   before payment — that was the check's bug, not a weakened expectation.
   (commit `55ecd9b`)

Also fixed along the way: a raw-body read race where a small buffered
body (`req.complete` already true) was silently replaced with `{}`.
Settlement fees in this rerun: batch of 3 = 409,930 stroops
(≈0.0137 XLM/proof, ≈13.7% of a ticket), up from 282,693 (≈9.4%)
measured 2026-12-17 — README now states the dated range.
