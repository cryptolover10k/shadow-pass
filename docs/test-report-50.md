# ShadowPass — mock-data audit + 51-scenario test report

**Date:** 2026-12-21 · **Result: 51/51 scenarios passed** ·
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

- Proving (Groth16, depth 20, Node): n=34, min 2145ms,
  median 2387ms, max 6722ms.
- Off-chain verify (merchant-reported): n=3, min 16ms,
  median 66ms, max 99ms.
- Settlement fees observed (stroops): 410881, 410881, 410880, 410881, 410881, 410881, 277862, 144862, 277862, 144862.
- Wallets/merchants generated: merchant-main `GD6Z75…GFUA`, merchant-auto `GDJYFI…5HJ6`, merchant-empty `GA4KEZ…UEZ3`, merchant-warm `GAJD7U…JNQK`, merchant-wrong (unfunded, proof binding only) `GAZ4JE…JVVH`, wallet-a `GC2RWZ…EDRD`, wallet-b `GD5ZZJ…744H`, wallet-c `GC3FLL…IRZ7`, wallet-d `GDUM6B…T7NT`, wallet-e `GBF7WP…NQGA`, wallet-unfunded `GDU4OT…CXHE`, wallet-f `GBCTDN…75QX`, wallet-g `GAVNTQ…FU5T`, wallet-h `GDZ7QA…MCT4`, wallet-i `GA4DWA…OR5D`, wallet-j-prod `GBHLH3…RBEV`, wallet-k-snapshot `GCJ7FV…TGHN`.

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
| 1 | Generated wallet A buys 1 ticket | `GC2RWZ…EDRD` | 1 deposit tx, 1 unspent ticket | 1 unspent, fee 18760 stroops | ✅ | 10.9s | [`d8d55944…`](https://stellar.expert/explorer/testnet/tx/d8d55944879c52f4c52fb84aab905e4928e056132a0aff332be82a241d8f3f63) |
| 2 | Generated wallet B buys 10 tickets | `GD5ZZJ…744H` | 1 deposit tx, 10 unspent | 10 unspent in 1 tx | ✅ | 11.2s | [`c6242b44…`](https://stellar.expert/explorer/testnet/tx/c6242b448d109fd5d746b6d16e32dad4cdb90d8954b064db8e6baef9ac6a701a) |
| 3 | Generated wallet C buys 32 tickets (contract cap) | `GC3FLL…IRZ7` | 1 deposit tx at cap | 32 tickets, 1 tx | ✅ | 14.7s | [`ec365752…`](https://stellar.expert/explorer/testnet/tx/ec36575255cd4eaf519c95930960b8adf5acfdc3555f54bfa24ef2eff223b9ba) |
| 4 | Generated wallet D buys 33 tickets (chunking) | `GDUM6B…T7NT` | 2 deposit txs (32+1) | 33 tickets in 2 txs | ✅ | 14.6s | [`387451a7…`](https://stellar.expert/explorer/testnet/tx/387451a70652da00bc1e1ebda3cbc0457f1ef88562b212adeadd85bf9b826d0d) [`23015315…`](https://stellar.expert/explorer/testnet/tx/230153158c1763683f14d4b6780f444a4987b908ed20715af4c2a54b210255c6) |
| 5 | Generated wallet E buys 100 tickets | `GBF7WP…NQGA` | 4 deposit txs (32+32+32+4) | 100 tickets in 4 txs, fees 165746 stroops | ✅ | 24.9s | [`d4bb3a97…`](https://stellar.expert/explorer/testnet/tx/d4bb3a971c6f365d604a03ee9a6139febbbe4aec307397efc34287393dffe3fd) [`0d1c5441…`](https://stellar.expert/explorer/testnet/tx/0d1c54412ef41651708bc71e95fd55f19fe8aa97eae1a0f7fe471abec0dc2848) [`366f44c4…`](https://stellar.expert/explorer/testnet/tx/366f44c487a19a0b4105eb2556ebb0e43d78de1e5cdf94d4030034958192f622) [`2d5938da…`](https://stellar.expert/explorer/testnet/tx/2d5938da7fc0bd721e70c818e8d5e1c2e950010e3a3de9f0fbe8531afb6c889a) |
| 6 | Unfunded generated wallet cannot buy | `GDU4OT…CXHE` | buyTickets rejects, no tickets activated | rejected: Account not found: GDU4OTY3NXMGQPG25UJ4HZGEQJYT7T2JXC6SWSCZCEHEM37AQV3NCXHE | ✅ | 0.0s | — |
| 7 | Export backup from B, import into fresh client F | `GD5ZZJ…744H`, `GBCTDN…75QX` | all B tickets imported | imported 10 tickets into GBCTDN…75QX's store | ✅ | 4.8s | — |
| 8 | Tampered backup is rejected | `GD5ZZJ…744H` | integrity check throws | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 9 | No-tickets wallet fetch fails with NoTicketsError | `GAVNTQ…FU5T` | typed error, nothing spent | NoTicketsError (no_tickets) | ✅ | 3.4s | — |
| 10 | Cold tree sync root matches contract (wallet H) | `GDZ7QA…MCT4` | synced root == latest_root | 1601 leaves, root 1e6032992720… matches | ✅ | 10.8s | — |
| 11 | Sync after another wallet deposits (I buys 3, H resyncs) | `GDZ7QA…MCT4`, `GA4DWA…OR5D` | H sees +3 leaves, root matches | leaves 1601 -> 1604, root matches | ✅ | 12.1s | [`47cd8861…`](https://stellar.expert/explorer/testnet/tx/47cd8861d29fc3494d00dc6a44f8769159ff2924b34a47d05987afd0e97cf4a8) |
| 12 | Spent ticket cannot be spent again locally (A pays, then no tickets) | `GC2RWZ…EDRD` | first pay ok, second fetch NoTicketsError | paid once (proof dec5e46b649f…), then NoTicketsError | ✅ | 3.6s | — |
| 13 | Unpaid request returns x402 v2 402 challenge | `GD6Z75…GFUA` | 402 + PAYMENT-REQUIRED header + shadow-pass accept | 402, scheme=shadow-pass, amount=1000000, resource=http://127.0.0.1:42193/ask | ✅ | 0.0s | — |
| 14 | Wallet B pays for 1 question | `GD5ZZJ…744H` | 200 + answer + disclaimer + receipt | 200, proof 67c47c45c5c8…, prove 2395ms, verify 66ms | ✅ | 3.1s | — |
| 15 | Wallet B pays for 3 questions in a row | `GD5ZZJ…744H` | 3×200, distinct nullifiers | 3 paid, 3 distinct nullifiers | ✅ | 8.5s | — |
| 16 | Wallet E pays for 5 questions | `GBF7WP…NQGA` | 5×200 | 5 paid | ✅ | 14.4s | — |
| 17 | Replayed payment header is rejected | `GD5ZZJ…744H` | 402 nullifier_reused, counter +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 18 | Same proof with tampered body is rejected | `GD5ZZJ…744H` | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 19 | Proof made for a different merchant is rejected | `GBF7WP…NQGA`, `GAZ4JE…JVVH` | 402 invalid_proof | 402 invalid_proof (merchant binding) | ✅ | 3.0s | — |
| 20 | Unknown root is rejected | `GBF7WP…NQGA` | 402 unknown_root | 402 unknown_root | ✅ | 2.8s | — |
| 21 | Malformed payment header is rejected | `GD6Z75…GFUA` | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 22 | Legacy X-PAYMENT header is accepted | `GD5ZZJ…744H` | 200 via legacy header | 200, header X-PAYMENT | ✅ | 2.9s | — |
| 23 | Concurrent spends from one wallet use distinct tickets | `GBF7WP…NQGA` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 8.1s | — |
| 24 | Two wallets interleaved stay unlinkable to merchant | `GD5ZZJ…744H`, `GBF7WP…NQGA` | both pay, stats payer=unknown | both paid, payer=unknown, distinct nullifiers | ✅ | 5.5s | — |
| 25 | Merchant stats counters move exactly with traffic | `GD5ZZJ…744H` | requests +2, validProofs +1, waiting +1 per paid fetch | requests 42->44, valid 16->17, waiting 16->17 | ✅ | 2.7s | — |
| 26 | CORS preflight from production origin | `GD6Z75…GFUA` | 204 + allow-origin echo + payment headers allowed | 204, origin echoed, payment-signature allowed | ✅ | 0.0s | — |
| 27 | Payment terms mismatch is rejected | `GBF7WP…NQGA` | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 2.6s | — |
| 28 | Suggested questions carry the canned-answer disclaimer | `GD6Z75…GFUA` | questions + disclaimer mentioning canned/not medical advice | 6 questions, disclaimer present | ✅ | 0.0s | — |
| 29 | Auto-settle fires at threshold 3 (merchant-auto) | `GBF7WP…NQGA`, `GDJYFI…5HJ6` | 3 pays settle without manual trigger | auto-settled, batches=1, earned=0.3 XLM | ✅ | 16.7s | [`edc2199c…`](https://stellar.expert/explorer/testnet/tx/edc2199caa79c26a88c401bd17cd31fff761059324e7e2b4d70f221f02360e8f) |
| 30 | Settle with empty queue is a no-op | `GA4KEZ…UEZ3` | settled=0, no tx | settled 0, waiting 0 | ✅ | 0.0s | — |
| 31 | Production merchant 402 resource URL is https | `GCUJWB…CDTF` | 402 with https resource URL (trust proxy fix) | 402, resource=https://shadowpass-merchant.onrender.com/ask | ✅ | 0.4s | — |
| 32 | Production merchant health reports production payTo + pool | `GCUJWB…CDTF` | ok=true, payTo and pool match | ok, payTo GCUJWB…CDTF, pool CDP6VC…ABME | ✅ | 0.1s | — |
| 33 | Manual settle drains queue in batches of ≤3 | `GD6Z75…GFUA` | waiting 0, every batch count ≤3, merchant paid | settled 17 proofs in 6 batches (3+3+3+3+3+2), earned 1.7 XLM | ✅ | 27.7s | [`9e3a70d4…`](https://stellar.expert/explorer/testnet/tx/9e3a70d4f679f66d89e1bce5c42ec5cdbf12b16d10104b6764fb43888d4d9910) [`b2ae8f2a…`](https://stellar.expert/explorer/testnet/tx/b2ae8f2a921321e3dae1ed98cd4b4581410dfb6e723708ecf790c504a025bff7) [`22e41b78…`](https://stellar.expert/explorer/testnet/tx/22e41b780dc40da884843bcf927a999bf91ab0d3330b92ed9d0460e771b892b3) [`3c05f821…`](https://stellar.expert/explorer/testnet/tx/3c05f8210098b829e9829791f96779678e810202fdcaaa89be8650e89af5e844) [`ce3032f7…`](https://stellar.expert/explorer/testnet/tx/ce3032f766f382c9e6f71d930de5f46f074a91066f0f7152d25ba323033230c7) [`95c9fb6e…`](https://stellar.expert/explorer/testnet/tx/95c9fb6e2f41e78cd71cfc90f6286f7b5327e20ed680a55913fda5941dd54fed) |
| 34 | Settle batch of exactly 1 | `GD5ZZJ…744H`, `GD6Z75…GFUA` | 1 proof, 1 batch tx | batch of 1, fee 144862 stroops | ✅ | 10.0s | [`20e30d56…`](https://stellar.expert/explorer/testnet/tx/20e30d56fdad6badc483992365cc1cab112376339f7695c19c7803f861fd93f0) |
| 35 | Settle batch of exactly 2 | `GBF7WP…NQGA`, `GD6Z75…GFUA` | 2 proofs, 1 batch tx | batch of 2, fee 277862 stroops | ✅ | 9.9s | [`7364f5f1…`](https://stellar.expert/explorer/testnet/tx/7364f5f16f16dc661c7948738fc2c42085cc98bce1662a0663725d6697fa7180) |
| 36 | Double-settle same proof on-chain is rejected | `GBF7WP…NQGA`, `GD6Z75…GFUA` | second redeem simulation fails NullifierAlreadySpent | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 5.3s | [`42410fe6…`](https://stellar.expert/explorer/testnet/tx/42410fe6a87d7c1327e70cfa5db88b3833c94685684e4863cc8b1728e4e15622) |
| 37 | Batch with one bad proof fails atomically | `GBF7WP…NQGA`, `GD6Z75…GFUA` | simulation fails, good nullifier stays unspent | atomic failure (InvalidProof), good ticket still unspent on-chain | ✅ | 2.8s | — |
| 38 | is_spent true for settled, false for unspent | `GBF7WP…NQGA` | on-chain nullifier set answers both ways | settled=true, unspent=false | ✅ | 0.3s | — |
| 39 | is_known_root true for latest, false for random | — | recent-roots ring answers both ways | latest 2a12765b94ab… known, random unknown | ✅ | 0.4s | — |
| 40 | Stats, latest_root and deposit events agree | — | leaves == nextLeafIndex, tree root == latest_root | 1604 deposits, 157 redeemed, 1604 event leaves, roots agree | ✅ | 2.1s | — |
| 41 | Poseidon JS outputs match shared test vectors | — | all vectors exact (Rust/circuit side covered by cargo tests) | 4/4 Poseidon vectors exact | ✅ | 0.0s | — |
| 42 | merchantHash matches shared vectors | — | all vectors exact | 4/4 merchantHash vectors exact | ✅ | 0.0s | — |
| 43 | requestHash matches shared vectors | — | all vectors exact | 3/3 requestHash vectors exact | ✅ | 0.0s | — |
| 44 | Verifier warm-up: cold vs warm verify timing | `GC3FLL…IRZ7`, `GAJD7U…JNQK` | first paid verify after warmUp well under cold 4,994ms | fresh-process dummy verify cold=446ms warm=3ms; merchant boot warmUp=3ms; first real verify=16ms (production cold was 4,994ms before warm-up) | ✅ | 5.4s | — |
| 45 | Tampered proof fails off-chain verification | `GBF7WP…NQGA` | snarkjs verify returns false | valid proof verifies, tampered proof rejected | ✅ | 2.6s | — |
| 46 | All 5 web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 1.6s | — |
| 47 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 3.0s | — |
| 48 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | stats fields present, payer=unknown | requests=9 valid=3 waiting=0 batches=2 payer=unknown | ✅ | 0.4s | — |
| 49 | OG image, favicon and manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 0.2s | — |
| 50 | Production paid flow: generated wallet buys 3, pays 3, auto-settles | `GBHLH3…RBEV`, `GCUJWB…CDTF` | 3 paid on production merchant, batch settles | bought 3, paid 3 on production, batches 2 -> 3, lastVerifyMs=99 | ✅ | 32.3s | [`51a2531a…`](https://stellar.expert/explorer/testnet/tx/51a2531aed10152b15d5d9e3f950817a692ad4b92876e81ee1851bb39911fec2) [`4e7b5783…`](https://stellar.expert/explorer/testnet/tx/4e7b5783208226ce9eb4c6c98c50d54592aa428dbe2aa4b280edda85d2318589) |
| 51 | Aged-out RPC window: fresh wallet syncs from leaf snapshot only, buys, pays production merchant | `GCJ7FV…TGHN`, `GCUJWB…CDTF` | snapshot leaves + events from snapshot ledger only; buy 3, production ask 200 | snapshot 947 leaves to ledger 6369683 (generated 2026-12-21T16:54:37.515Z); events before that ledger ignored; bought 3, root verified, production ask 200, proof 80a908b4aad5…, prove 2544ms | ✅ | 13.4s | [`922fcebd…`](https://stellar.expert/explorer/testnet/tx/922fcebd88b3840df6e413ebe3f07d6103ea9af01ad243fcaa6f3a07bc7c89bd) |

Existing suites are run separately and are not part of the 51:
`npm test` (root unit/integration), `npm run test -w @shadowpass/web`,
and the pool contract's cargo tests.
