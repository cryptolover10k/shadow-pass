# ShadowPass — mock-data audit + 50-scenario test report

**Date:** 2026-12-17 · **Result: 50/50 scenarios passed** ·
16 fresh testnet wallets/merchants generated for this run ·
pool `CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2` (0.01 XLM/ticket) · live web https://shadowpass.govmind.xyz · production
merchant https://shadowpass-merchant.onrender.com

Reproduce: `npm run test:50` (builds, then runs `scripts/test-50.mjs`;
secrets land in gitignored `.local/test50/`, report + machine-readable
`docs/test-50-results.json` are rewritten). Payments run against a local
demo merchant with its own generated key so production stats are only touched
by the labelled production scenarios (#31, #32, #48, #50). Testnet only.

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

- Proving (Groth16, depth 20, Node): n=33, min 2098ms,
  median 2405ms, max 7133ms.
- Off-chain verify (merchant-reported): n=3, min 27ms,
  median 45ms, max 78ms.
- Settlement fees observed (stroops): 256991, 256990, 256990, 256990, 256990, 256990, 175261, 93552, 175261, 93552.
- Wallets/merchants generated: merchant-main `GAY3QG…LJLF`, merchant-auto `GBCH5U…4HTS`, merchant-empty `GAUNKJ…BSCW`, merchant-warm `GCQHFT…PLYD`, merchant-wrong (unfunded, proof binding only) `GDGMHB…UNB4`, wallet-a `GCBIL5…6YCG`, wallet-b `GAOT5B…5RPF`, wallet-c `GAQY37…4HOM`, wallet-d `GC46TE…QXP4`, wallet-e `GCXJ7D…RT3E`, wallet-unfunded `GBHUWW…XFGL`, wallet-f `GBAV4A…UGBX`, wallet-g `GDVVI5…GMY4`, wallet-h `GDL7T4…3MYW`, wallet-i `GBBQTT…KJS2`, wallet-j-prod `GC7CN7…KIR6`.

## The 50 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
| 1 | Generated wallet A buys 1 ticket | `GCBIL5…6YCG` | 1 deposit tx, 1 unspent ticket | 1 unspent, fee 100679 stroops | ✅ | 10.2s | [`240870c0…`](https://stellar.expert/explorer/testnet/tx/240870c00305ddd7ca0dd8cd368263965108d5911d34f731ff6740f878b94f8c) |
| 2 | Generated wallet B buys 10 tickets | `GAOT5B…5RPF` | 1 deposit tx, 10 unspent | 10 unspent in 1 tx | ✅ | 9.9s | [`0055815e…`](https://stellar.expert/explorer/testnet/tx/0055815eca13b7ee6f14f348c816861fe661f13481f83bee7aea840a5a962f1c) |
| 3 | Generated wallet C buys 32 tickets (contract cap) | `GAQY37…4HOM` | 1 deposit tx at cap | 32 tickets, 1 tx | ✅ | 9.6s | [`23144bb3…`](https://stellar.expert/explorer/testnet/tx/23144bb38138ddab7de8a79a8feb8fb7e2d34069e4940e58fe1d61a9a09375d7) |
| 4 | Generated wallet D buys 33 tickets (chunking) | `GC46TE…QXP4` | 2 deposit txs (32+1) | 33 tickets in 2 txs | ✅ | 15.6s | [`2ad48cf5…`](https://stellar.expert/explorer/testnet/tx/2ad48cf5164cd3f067350075377771fef949bdf87b3a195d6b72d69e3809e406) [`2b3e8aa5…`](https://stellar.expert/explorer/testnet/tx/2b3e8aa51e50ac0e895a53b2f07b23c7078da154cea7b3c4ffe3c73fbaeaca90) |
| 5 | Generated wallet E buys 100 tickets | `GCXJ7D…RT3E` | 4 deposit txs (32+32+32+4) | 100 tickets in 4 txs, fees 494548 stroops | ✅ | 25.0s | [`cf4f4d10…`](https://stellar.expert/explorer/testnet/tx/cf4f4d10e38b427854571dd80627088025a53e73ca8796dd2db327f83157b9a3) [`f7672e1d…`](https://stellar.expert/explorer/testnet/tx/f7672e1da991f843c98cb33dae5d30dc31cc20063badb351b155099ef048d85f) [`e7c0a37b…`](https://stellar.expert/explorer/testnet/tx/e7c0a37bbd3d66def6558936207a2016659c37e444ce76328c9dd165c8d5b62b) [`6992f850…`](https://stellar.expert/explorer/testnet/tx/6992f85007e0c8838c37f924f0ce14ea792cbbfd66ddab545f3825fc4f83ae6f) |
| 6 | Unfunded generated wallet cannot buy | `GBHUWW…XFGL` | buyTickets rejects, no tickets activated | rejected: Account not found: GBHUWW2BP7KPMRI6CEN7ENWJEF22YEQILVOSLVW7DONPACFMEXAEXFGL | ✅ | 0.1s | — |
| 7 | Export backup from B, import into fresh client F | `GAOT5B…5RPF`, `GBAV4A…UGBX` | all B tickets imported | imported 10 tickets into GBAV4A…UGBX's store | ✅ | 3.3s | — |
| 8 | Tampered backup is rejected | `GAOT5B…5RPF` | integrity check throws | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 9 | No-tickets wallet fetch fails with NoTicketsError | `GDVVI5…GMY4` | typed error, nothing spent | NoTicketsError (no_tickets) | ✅ | 8.2s | — |
| 10 | Cold tree sync root matches contract (wallet H) | `GDL7T4…3MYW` | synced root == latest_root | 1092 leaves, root 1d1c256a0d82… matches | ✅ | 4.1s | — |
| 11 | Sync after another wallet deposits (I buys 3, H resyncs) | `GDL7T4…3MYW`, `GBBQTT…KJS2` | H sees +3 leaves, root matches | leaves 1092 -> 1095, root matches | ✅ | 9.6s | [`1d938883…`](https://stellar.expert/explorer/testnet/tx/1d938883257075e3e17b96e24e9783d3cdc15908e43ccb0bc7fe2425b2e81b7a) |
| 12 | Spent ticket cannot be spent again locally (A pays, then no tickets) | `GCBIL5…6YCG` | first pay ok, second fetch NoTicketsError | paid once (proof 1a40679ea3d0…), then NoTicketsError | ✅ | 3.3s | — |
| 13 | Unpaid request returns x402 v2 402 challenge | `GAY3QG…LJLF` | 402 + PAYMENT-REQUIRED header + shadow-pass accept | 402, scheme=shadow-pass, amount=100000, resource=http://127.0.0.1:35307/ask | ✅ | 0.0s | — |
| 14 | Wallet B pays for 1 question | `GAOT5B…5RPF` | 200 + answer + disclaimer + receipt | 200, proof 1282cf2fa1ea…, prove 2436ms, verify 45ms | ✅ | 3.1s | — |
| 15 | Wallet B pays for 3 questions in a row | `GAOT5B…5RPF` | 3×200, distinct nullifiers | 3 paid, 3 distinct nullifiers | ✅ | 8.3s | — |
| 16 | Wallet E pays for 5 questions | `GCXJ7D…RT3E` | 5×200 | 5 paid | ✅ | 14.2s | — |
| 17 | Replayed payment header is rejected | `GAOT5B…5RPF` | 402 nullifier_reused, counter +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 18 | Same proof with tampered body is rejected | `GAOT5B…5RPF` | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 19 | Proof made for a different merchant is rejected | `GCXJ7D…RT3E`, `GDGMHB…UNB4` | 402 invalid_proof | 402 invalid_proof (merchant binding) | ✅ | 3.1s | — |
| 20 | Unknown root is rejected | `GCXJ7D…RT3E` | 402 unknown_root | 402 unknown_root | ✅ | 2.8s | — |
| 21 | Malformed payment header is rejected | `GAY3QG…LJLF` | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 22 | Legacy X-PAYMENT header is accepted | `GAOT5B…5RPF` | 200 via legacy header | 200, header X-PAYMENT | ✅ | 2.8s | — |
| 23 | Concurrent spends from one wallet use distinct tickets | `GCXJ7D…RT3E` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 8.4s | — |
| 24 | Two wallets interleaved stay unlinkable to merchant | `GAOT5B…5RPF`, `GCXJ7D…RT3E` | both pay, stats payer=unknown | both paid, payer=unknown, distinct nullifiers | ✅ | 5.7s | — |
| 25 | Merchant stats counters move exactly with traffic | `GAOT5B…5RPF` | requests +2, validProofs +1, waiting +1 per paid fetch | requests 42->44, valid 16->17, waiting 16->17 | ✅ | 2.9s | — |
| 26 | CORS preflight from production origin | `GAY3QG…LJLF` | 204 + allow-origin echo + payment headers allowed | 204, origin echoed, payment-signature allowed | ✅ | 0.0s | — |
| 27 | Payment terms mismatch is rejected | `GCXJ7D…RT3E` | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 2.8s | — |
| 28 | Suggested questions carry the canned-answer disclaimer | `GAY3QG…LJLF` | questions + disclaimer mentioning canned/not medical advice | 6 questions, disclaimer present | ✅ | 0.0s | — |
| 29 | Auto-settle fires at threshold 3 (merchant-auto) | `GCXJ7D…RT3E`, `GBCH5U…4HTS` | 3 pays settle without manual trigger | auto-settled, batches=1, earned=0.03 XLM | ✅ | 15.5s | [`eb484d8c…`](https://stellar.expert/explorer/testnet/tx/eb484d8c30f348fdf7e9cbb733cf869319a5228e3a508788fa81da8597c382a9) |
| 30 | Settle with empty queue is a no-op | `GAUNKJ…BSCW` | settled=0, no tx | settled 0, waiting 0 | ✅ | 0.0s | — |
| 31 | Production merchant 402 resource URL is https | `GCUJWB…CDTF` | 402 with https resource URL (trust proxy fix) | 402, resource=https://shadowpass-merchant.onrender.com/ask | ✅ | 0.5s | — |
| 32 | Production merchant health reports production payTo + pool | `GCUJWB…CDTF` | ok=true, payTo and pool match | ok, payTo GCUJWB…CDTF, pool CBTZOQ…3EY2 | ✅ | 0.1s | — |
| 33 | Manual settle drains queue in batches of ≤3 | `GAY3QG…LJLF` | waiting 0, every batch count ≤3, merchant paid | settled 17 proofs in 6 batches (3+3+3+3+3+2), earned 0.17 XLM | ✅ | 29.9s | [`bce6df01…`](https://stellar.expert/explorer/testnet/tx/bce6df01b5251f6ba22b4b81a9c574d6896631eb05b398ed561fa2ed3b52b182) [`1a3ff1ae…`](https://stellar.expert/explorer/testnet/tx/1a3ff1aeb02e8aa3aedbd8b7c3eabc1efe28109dd03d2152a7d5d7a3233d9afe) [`252bf717…`](https://stellar.expert/explorer/testnet/tx/252bf717294320ee3ebda69e1c65042d649a53259356c7bf6d4a15b48af9d77b) [`3f097eb9…`](https://stellar.expert/explorer/testnet/tx/3f097eb97afdb0c0b88dbdeb8ceda59be4e2edc8b17faed499a02a491ca2f151) [`dab17a5b…`](https://stellar.expert/explorer/testnet/tx/dab17a5bfec8ffda733d61af881a34d23bac5bb3561ef1f877b130060a1a36c2) [`7a14d650…`](https://stellar.expert/explorer/testnet/tx/7a14d65076259f3b3827ce962c95ae2ff38cca09b314ccf2d146f8fefa86d0aa) |
| 34 | Settle batch of exactly 1 | `GAOT5B…5RPF`, `GAY3QG…LJLF` | 1 proof, 1 batch tx | batch of 1, fee 93552 stroops | ✅ | 10.0s | [`e7a264d4…`](https://stellar.expert/explorer/testnet/tx/e7a264d468d19f300e7dfa14e08d565dd4a126c0058dfea3f885e037e02536bb) |
| 35 | Settle batch of exactly 2 | `GCXJ7D…RT3E`, `GAY3QG…LJLF` | 2 proofs, 1 batch tx | batch of 2, fee 175261 stroops | ✅ | 9.7s | [`6c69e125…`](https://stellar.expert/explorer/testnet/tx/6c69e125c11be0aeef62002bf005fdf808b9438eaa05a3dead1f70399a94d252) |
| 36 | Double-settle same proof on-chain is rejected | `GCXJ7D…RT3E`, `GAY3QG…LJLF` | second redeem simulation fails NullifierAlreadySpent | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 5.6s | [`f1536f39…`](https://stellar.expert/explorer/testnet/tx/f1536f39a0cbe4a052becdbe591b17bef33fba2ef527a07c3933c97836e957cd) |
| 37 | Batch with one bad proof fails atomically | `GCXJ7D…RT3E`, `GAY3QG…LJLF` | simulation fails, good nullifier stays unspent | atomic failure (InvalidProof), good ticket still unspent on-chain | ✅ | 3.0s | — |
| 38 | is_spent true for settled, false for unspent | `GCXJ7D…RT3E` | on-chain nullifier set answers both ways | settled=true, unspent=false | ✅ | 0.4s | — |
| 39 | is_known_root true for latest, false for random | — | recent-roots ring answers both ways | latest 303dda65572e… known, random unknown | ✅ | 0.5s | — |
| 40 | Stats, latest_root and deposit events agree | — | leaves == nextLeafIndex, tree root == latest_root | 1095 deposits, 114 redeemed, 1095 event leaves, roots agree | ✅ | 2.0s | — |
| 41 | Poseidon JS outputs match shared test vectors | — | all vectors exact (Rust/circuit side covered by cargo tests) | 4/4 Poseidon vectors exact | ✅ | 0.0s | — |
| 42 | merchantHash matches shared vectors | — | all vectors exact | 4/4 merchantHash vectors exact | ✅ | 0.0s | — |
| 43 | requestHash matches shared vectors | — | all vectors exact | 3/3 requestHash vectors exact | ✅ | 0.0s | — |
| 44 | Verifier warm-up: cold vs warm verify timing | `GAQY37…4HOM`, `GCQHFT…PLYD` | first paid verify after warmUp well under cold 4,994ms | fresh-process dummy verify cold=774ms warm=16ms; merchant boot warmUp=3ms; first real verify=27ms (production cold was 4,994ms before warm-up) | ✅ | 6.2s | — |
| 45 | Tampered proof fails off-chain verification | `GCXJ7D…RT3E` | snarkjs verify returns false | valid proof verifies, tampered proof rejected | ✅ | 2.7s | — |
| 46 | All 5 web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 2.2s | — |
| 47 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 3.2s | — |
| 48 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | stats fields present, payer=unknown | requests=23 valid=9 waiting=0 batches=3 payer=unknown | ✅ | 0.5s | — |
| 49 | OG image, favicon and manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 0.6s | — |
| 50 | Production paid flow: generated wallet buys 3, pays 3, auto-settles | `GC7CN7…KIR6`, `GCUJWB…CDTF` | 3 paid on production merchant, batch settles | bought 3, paid 3 on production, batches 3 -> 4, lastVerifyMs=78 | ✅ | 28.6s | [`5e073deb…`](https://stellar.expert/explorer/testnet/tx/5e073deb3e8c40d161eda9e28b510606f617ac99b48787101e979f8157f8a33d) [`28d73611…`](https://stellar.expert/explorer/testnet/tx/28d736110fa150420359a6ed51871e33a0860675d4933e2b40b1c619a63b2a5b) |

Existing suites are run separately and are not part of the 50:
`npm test` (root unit/integration), `npm run test -w @shadowpass/web`,
and the pool contract's cargo tests.
