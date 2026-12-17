# ShadowPass — mock-data audit + 51-scenario test report

**Date:** 2026-12-17 · **Result: 51/51 scenarios passed** ·
17 fresh testnet wallets/merchants generated for this run ·
pool `CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME` (0.1 XLM/ticket) · live web https://shadowpass.govmind.xyz · production
merchant https://shadowpass-merchant.onrender.com

Reproduce: `npm run test:50` (builds, then runs `scripts/test-50.mjs`;
secrets land in gitignored `.local/test50/`, report + machine-readable
`docs/test-50-results.json` are rewritten). Payments run against a local
demo merchant with its own generated key so production stats are only touched
by the labelled production scenarios (#31, #32, #48, #50, #51). Testnet only.

> Scenario #51 (added 2026-12-17) covers leaf-snapshot tree sync: a fresh
> wallet forced to ignore deposit events older than the published snapshot
> (simulating RPC retention aging) buys tickets and pays the production
> merchant. File/script names keep "50" for link stability; the counts in
> this report are the real current counts.

## Mock-data audit (2026-12-17)

I audited the whole repo for hard-coded balances/counts, fallback values
shown when APIs fail, fixture data presented as live, placeholder
addresses/tx hashes, and stale numbers presented as current. Found and fixed:

| Item | Action |
|---|---|
| Chain screen substituted recorded SDK settlement batches (hard-coded count/amount) when the merchant had none | Removed the fallback; honest empty state until this merchant settles |
| Landing + chain recorded txs (real, but static) read as current state | Labelled "recorded … 2026-12-16" / dated normal-trail note |
| Demo suggested questions duplicated as a local fallback list | Removed; questions come only from the merchant, none shown when offline |
| Default merchant address in web config/.env.example was the old local merchant | Updated to the production merchant `GCUJWB…DTF` |
| `api.example` placeholder URLs in landing snippet + client docs | Replaced with the real production merchant URL |
| Seeded local spend record screenshot in docs | Deleted; note left in deploy report |
| README stale numbers (21 tests, undated pool stats, "1¢ tickets") | Corrected/dated |
| Screenshots show 2026-12-16 numbers | Captioned as dated captures in web report |
| Merchant 402 `resource.url` was `http://` behind Render's proxy | trust proxy + x-forwarded-proto handling; scenario #31 verifies https |
| First production proof check took 4,994ms cold | Verifier warm-up on boot + verify parallel with RPC checks; scenario #44 measures cold vs warm |
| Mobile Merchant table/code overflow; false "no tickets" flash | Responsive CSS; tickets-loaded state before empty state |
| Concurrent `fetch()` calls could pick the same ticket | In-process ticket reservation in the client SDK; scenario #23 |

Verified clean (no mock data): wallet/merchant/demo screens (all numbers from
contract stats, merchant stats, or the browser ticket store; empty/offline
states are explicit), pool count (live contract read, "…" while loading),
seed tickets (real deposits, secrets discarded, disclosed), canned health
answers + suggested questions (disclosed demo content with disclaimer on
every response — kept, labelled), test fixtures (test-only, never in
production paths).

## Summary by category

| Category | Passed |
|---|---|
| Wallet & tickets | 12/12 |
| Payments | 20/20 |
| Settlement & chain | 8/8 |
| Crypto & vectors | 5/5 |
| Production smoke | 5/5 |
| Tree sync (snapshot) | 1/1 |

- Proving (Groth16, depth 20, Node): n=34, min 2124ms,
  median 2340ms, max 6374ms.
- Off-chain verify (merchant-reported): n=3, min 31ms,
  median 58ms, max 64ms.
- Settlement fees observed (stroops): 282693, 282693, 282693, 282693, 282693, 282692, 192160, 101647, 192160, 101647.
- Wallets/merchants generated: merchant-main `GAA425…IWMB`, merchant-auto `GCHTHU…TJLX`, merchant-empty `GDG6MZ…GFOX`, merchant-warm `GC6G2A…VI7G`, merchant-wrong (unfunded, proof binding only) `GDUZ7U…MYZT`, wallet-a `GDYHOE…D5YE`, wallet-b `GCEUNW…TDGT`, wallet-c `GBPOEO…2JWB`, wallet-d `GCVU2N…SUTF`, wallet-e `GASI2X…PIXM`, wallet-unfunded `GDC4L2…TZXY`, wallet-f `GBSMZZ…236J`, wallet-g `GAD42F…FUYT`, wallet-h `GB55FK…RKJA`, wallet-i `GCDXYY…VLPT`, wallet-j-prod `GBLOC2…EB4V`, wallet-k-snapshot `GDBEY6…SM5I`.

## Screenshots

Captured 2026-12-17 from the evening 50-scenario rerun (started 17:35
Lagos, 50/50 at the time). The harness has since grown to 51 scenarios
(#51, leaf-snapshot sync, added later on 2026-12-17), so these captures
still show 50 — they are dated history, not the current run. The table
below is this run's data.

![Terminal output of the 2026-12-17 test:50 rerun showing all 50 scenarios PASS](screenshots/test-50-terminal.png)

*Real terminal output of `npm run test:50` on 2026-12-17, rendered from
the captured log file.*

![README test-report section with category table and measured timings](screenshots/test-50-readme.png)

*The README "Test report" section as of 2026-12-17, rendered locally from
README.md for capture.*

![Test report summary and scenarios 1-20 table with pass marks and tx links](screenshots/test-50-report-table.png)

*Excerpt of the 2026-12-17 report (summary + scenarios 1–20), rendered
locally for capture; the full table for this run is below.*

## The 51 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
| 1 | Generated wallet A buys 1 ticket | `GDYHOE…D5YE` | 1 deposit tx, 1 unspent ticket | 1 unspent, fee 112805 stroops | ✅ | 11.4s | [`8d4c931d…`](https://stellar.expert/explorer/testnet/tx/8d4c931d3754b2082ea6b8cb4fefbd834de725a3d9be188743e29b0e600fc764) |
| 2 | Generated wallet B buys 10 tickets | `GCEUNW…TDGT` | 1 deposit tx, 10 unspent | 10 unspent in 1 tx | ✅ | 10.7s | [`0f7f2b77…`](https://stellar.expert/explorer/testnet/tx/0f7f2b7775f4ae89ac8849b9b1907460ff0d5ec1cd87d2b7b946fb0cf10273b9) |
| 3 | Generated wallet C buys 32 tickets (contract cap) | `GBPOEO…2JWB` | 1 deposit tx at cap | 32 tickets, 1 tx | ✅ | 12.6s | [`c17d2105…`](https://stellar.expert/explorer/testnet/tx/c17d21055ff698f3f66ad559ca6b46ae010c6dfea8586a2d1040133cf32675dc) |
| 4 | Generated wallet D buys 33 tickets (chunking) | `GCVU2N…SUTF` | 2 deposit txs (32+1) | 33 tickets in 2 txs | ✅ | 15.2s | [`91b690df…`](https://stellar.expert/explorer/testnet/tx/91b690df4010d9a5110a1bfbf2bb87351af1c970fae4a790cbdadb98e0a7971b) [`731ae67c…`](https://stellar.expert/explorer/testnet/tx/731ae67cf97f7afd5088e7e62c998fd772b8c9aa999379e757f56cc3964483e3) |
| 5 | Generated wallet E buys 100 tickets | `GASI2X…PIXM` | 4 deposit txs (32+32+32+4) | 100 tickets in 4 txs, fees 541706 stroops | ✅ | 27.4s | [`7f440b84…`](https://stellar.expert/explorer/testnet/tx/7f440b840d018ee8a0f419230141d6b3826110fa7b0edf331f2e468ea14c9444) [`7ba46d59…`](https://stellar.expert/explorer/testnet/tx/7ba46d59cd0d8767d7df5d06c697ac811b0534d8c7a63c4d1023bc49889ab1bd) [`2d721f73…`](https://stellar.expert/explorer/testnet/tx/2d721f73d4edb832ec0ab7fc72bf813d134d8dd7951be1315cca17cc8b8d6681) [`03b23abd…`](https://stellar.expert/explorer/testnet/tx/03b23abdcf47696790ea2e5829ade9de78ca7f3208131b1bc3c52919ad79211e) |
| 6 | Unfunded generated wallet cannot buy | `GDC4L2…TZXY` | buyTickets rejects, no tickets activated | rejected: Account not found: GDC4L2LN7S3G2XQ74WAXGDGITTOAABITIY6FJGPMPAMCTBVZZJXATZXY | ✅ | 0.1s | — |
| 7 | Export backup from B, import into fresh client F | `GCEUNW…TDGT`, `GBSMZZ…236J` | all B tickets imported | imported 10 tickets into GBSMZZ…236J's store | ✅ | 9.4s | — |
| 8 | Tampered backup is rejected | `GCEUNW…TDGT` | integrity check throws | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 9 | No-tickets wallet fetch fails with NoTicketsError | `GAD42F…FUYT` | typed error, nothing spent | NoTicketsError (no_tickets) | ✅ | 3.2s | — |
| 10 | Cold tree sync root matches contract (wallet H) | `GB55FK…RKJA` | synced root == latest_root | 422 leaves, root 0d3f9c038f1e… matches | ✅ | 7.8s | — |
| 11 | Sync after another wallet deposits (I buys 3, H resyncs) | `GB55FK…RKJA`, `GCDXYY…VLPT` | H sees +3 leaves, root matches | leaves 422 -> 425, root matches | ✅ | 12.5s | [`aea576fd…`](https://stellar.expert/explorer/testnet/tx/aea576fd9ddc129768aae559172b4024ef4bd5505d6ee10ec00244e1764c281d) |
| 12 | Spent ticket cannot be spent again locally (A pays, then no tickets) | `GDYHOE…D5YE` | first pay ok, second fetch NoTicketsError | paid once (proof 0102e3924a4a…), then NoTicketsError | ✅ | 3.3s | — |
| 13 | Unpaid request returns x402 v2 402 challenge | `GAA425…IWMB` | 402 + PAYMENT-REQUIRED header + shadow-pass accept | 402, scheme=shadow-pass, amount=1000000, resource=http://127.0.0.1:40711/ask | ✅ | 0.0s | — |
| 14 | Wallet B pays for 1 question | `GCEUNW…TDGT` | 200 + answer + disclaimer + receipt | 200, proof b5c747add059…, prove 2305ms, verify 58ms | ✅ | 3.2s | — |
| 15 | Wallet B pays for 3 questions in a row | `GCEUNW…TDGT` | 3×200, distinct nullifiers | 3 paid, 3 distinct nullifiers | ✅ | 8.0s | — |
| 16 | Wallet E pays for 5 questions | `GASI2X…PIXM` | 5×200 | 5 paid | ✅ | 14.9s | — |
| 17 | Replayed payment header is rejected | `GCEUNW…TDGT` | 402 nullifier_reused, counter +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 18 | Same proof with tampered body is rejected | `GCEUNW…TDGT` | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 19 | Proof made for a different merchant is rejected | `GASI2X…PIXM`, `GDUZ7U…MYZT` | 402 invalid_proof | 402 invalid_proof (merchant binding) | ✅ | 2.6s | — |
| 20 | Unknown root is rejected | `GASI2X…PIXM` | 402 unknown_root | 402 unknown_root | ✅ | 2.5s | — |
| 21 | Malformed payment header is rejected | `GAA425…IWMB` | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 22 | Legacy X-PAYMENT header is accepted | `GCEUNW…TDGT` | 200 via legacy header | 200, header X-PAYMENT | ✅ | 2.7s | — |
| 23 | Concurrent spends from one wallet use distinct tickets | `GASI2X…PIXM` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 7.4s | — |
| 24 | Two wallets interleaved stay unlinkable to merchant | `GCEUNW…TDGT`, `GASI2X…PIXM` | both pay, stats payer=unknown | both paid, payer=unknown, distinct nullifiers | ✅ | 5.3s | — |
| 25 | Merchant stats counters move exactly with traffic | `GCEUNW…TDGT` | requests +2, validProofs +1, waiting +1 per paid fetch | requests 42->44, valid 16->17, waiting 16->17 | ✅ | 2.8s | — |
| 26 | CORS preflight from production origin | `GAA425…IWMB` | 204 + allow-origin echo + payment headers allowed | 204, origin echoed, payment-signature allowed | ✅ | 0.0s | — |
| 27 | Payment terms mismatch is rejected | `GASI2X…PIXM` | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 2.5s | — |
| 28 | Suggested questions carry the canned-answer disclaimer | `GAA425…IWMB` | questions + disclaimer mentioning canned/not medical advice | 6 questions, disclaimer present | ✅ | 0.0s | — |
| 29 | Auto-settle fires at threshold 3 (merchant-auto) | `GASI2X…PIXM`, `GCHTHU…TJLX` | 3 pays settle without manual trigger | auto-settled, batches=1, earned=0.3 XLM | ✅ | 14.2s | [`1204c7c7…`](https://stellar.expert/explorer/testnet/tx/1204c7c796fa64d90a2fc35b7634991040df02dd1dd605992c927dae4f7de101) |
| 30 | Settle with empty queue is a no-op | `GDG6MZ…GFOX` | settled=0, no tx | settled 0, waiting 0 | ✅ | 0.0s | — |
| 31 | Production merchant 402 resource URL is https | `GCUJWB…CDTF` | 402 with https resource URL (trust proxy fix) | 402, resource=https://shadowpass-merchant.onrender.com/ask | ✅ | 0.5s | — |
| 32 | Production merchant health reports production payTo + pool | `GCUJWB…CDTF` | ok=true, payTo and pool match | ok, payTo GCUJWB…CDTF, pool CDP6VC…ABME | ✅ | 0.1s | — |
| 33 | Manual settle drains queue in batches of ≤3 | `GAA425…IWMB` | waiting 0, every batch count ≤3, merchant paid | settled 17 proofs in 6 batches (3+3+3+3+3+2), earned 1.7 XLM | ✅ | 28.2s | [`95284762…`](https://stellar.expert/explorer/testnet/tx/95284762570a7b8241201e58b5e0a69320f1e45287082dca62d3db62cba27205) [`4ff69640…`](https://stellar.expert/explorer/testnet/tx/4ff6964012ca69455cf4d7f1ba6acde21643e6f6eefcf8b70d657aed49874216) [`841afa29…`](https://stellar.expert/explorer/testnet/tx/841afa2920c0077c33851897468cf03445c958aa8dcc803f8c4c573ed55c407d) [`f372d3ef…`](https://stellar.expert/explorer/testnet/tx/f372d3effb7ae86cd70d9fe78eb41f299c003a4a0af1e4edd6a85a39b1a15b25) [`a073f9bf…`](https://stellar.expert/explorer/testnet/tx/a073f9bf96e9852158a0782003d6ed0ebd22e10967915ff91ba6136ec5ad3c85) [`2c7b217d…`](https://stellar.expert/explorer/testnet/tx/2c7b217d288e06244f9cbc9034511ef12d6642d7bd142a9dcf58a0567cc1719d) |
| 34 | Settle batch of exactly 1 | `GCEUNW…TDGT`, `GAA425…IWMB` | 1 proof, 1 batch tx | batch of 1, fee 101647 stroops | ✅ | 5.5s | [`98e0ae31…`](https://stellar.expert/explorer/testnet/tx/98e0ae31ec74cbb7fbb662bf450a17eab6000b9cb70d8ab392cbc498b5a413ff) |
| 35 | Settle batch of exactly 2 | `GASI2X…PIXM`, `GAA425…IWMB` | 2 proofs, 1 batch tx | batch of 2, fee 192160 stroops | ✅ | 9.6s | [`99dd2010…`](https://stellar.expert/explorer/testnet/tx/99dd20107bb75c089c6814a077d3f8d22a6211df0f831a0c534afb6b78b73969) |
| 36 | Double-settle same proof on-chain is rejected | `GASI2X…PIXM`, `GAA425…IWMB` | second redeem simulation fails NullifierAlreadySpent | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 5.1s | [`da669f71…`](https://stellar.expert/explorer/testnet/tx/da669f71c06a33732043eabfa93b6057be5ebde8b101c8db7569bba0b71d79e8) |
| 37 | Batch with one bad proof fails atomically | `GASI2X…PIXM`, `GAA425…IWMB` | simulation fails, good nullifier stays unspent | atomic failure (InvalidProof), good ticket still unspent on-chain | ✅ | 2.8s | — |
| 38 | is_spent true for settled, false for unspent | `GASI2X…PIXM` | on-chain nullifier set answers both ways | settled=true, unspent=false | ✅ | 0.2s | — |
| 39 | is_known_root true for latest, false for random | — | recent-roots ring answers both ways | latest 224c09ec2b47… known, random unknown | ✅ | 0.4s | — |
| 40 | Stats, latest_root and deposit events agree | — | leaves == nextLeafIndex, tree root == latest_root | 425 deposits, 28 redeemed, 425 event leaves, roots agree | ✅ | 1.2s | — |
| 41 | Poseidon JS outputs match shared test vectors | — | all vectors exact (Rust/circuit side covered by cargo tests) | 4/4 Poseidon vectors exact | ✅ | 0.0s | — |
| 42 | merchantHash matches shared vectors | — | all vectors exact | 4/4 merchantHash vectors exact | ✅ | 0.0s | — |
| 43 | requestHash matches shared vectors | — | all vectors exact | 3/3 requestHash vectors exact | ✅ | 0.0s | — |
| 44 | Verifier warm-up: cold vs warm verify timing | `GBPOEO…2JWB`, `GC6G2A…VI7G` | first paid verify after warmUp well under cold 4,994ms | fresh-process dummy verify cold=527ms warm=3ms; merchant boot warmUp=3ms; first real verify=31ms (production cold was 4,994ms before warm-up) | ✅ | 4.1s | — |
| 45 | Tampered proof fails off-chain verification | `GASI2X…PIXM` | snarkjs verify returns false | valid proof verifies, tampered proof rejected | ✅ | 2.4s | — |
| 46 | All 5 web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 1.2s | — |
| 47 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 3.1s | — |
| 48 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | stats fields present, payer=unknown | requests=1 valid=0 waiting=0 batches=0 payer=unknown | ✅ | 0.5s | — |
| 49 | OG image, favicon and manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 0.3s | — |
| 50 | Production paid flow: generated wallet buys 3, pays 3, auto-settles | `GBLOC2…EB4V`, `GCUJWB…CDTF` | 3 paid on production merchant, batch settles | bought 3, paid 3 on production, batches 0 -> 2, lastVerifyMs=64 | ✅ | 30.9s | [`23bba296…`](https://stellar.expert/explorer/testnet/tx/23bba2963b977014edaeb15baea64ad3cf2ac6df9451fa6e6344fe21dfaf7e00) [`62ffe7f7…`](https://stellar.expert/explorer/testnet/tx/62ffe7f7039e867420aeacedd80a352c651a3dc28b9628652bf622945f309ba9) |
| 51 | Aged-out RPC window: fresh wallet syncs from leaf snapshot only, buys, pays production merchant | `GDBEY6…SM5I`, `GCUJWB…CDTF` | snapshot leaves + events from snapshot ledger only; buy 3, production ask 200 | snapshot 246 leaves to ledger 6301290 (generated 2026-12-17T17:55:08.508Z); events before that ledger ignored; bought 3, root verified, production ask 200, proof 2379166664c0…, prove 2415ms | ✅ | 12.4s | [`6783d2fa…`](https://stellar.expert/explorer/testnet/tx/6783d2fa54058e9e74dee9509cdbc759b2d8d08c833ea6389f685c77cafaebb7) |

Existing suites are run separately and are not part of the 51:
`npm test` (root unit/integration), `npm run test -w @shadowpass/web`,
and the pool contract's cargo tests.
