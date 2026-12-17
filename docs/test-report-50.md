# ShadowPass — mock-data audit + 50-scenario test report

**Date:** 2026-12-17 · **Result: 50/50 scenarios passed** ·
16 fresh testnet wallets/merchants generated for this run ·
pool `CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2` (0.01 XLM/ticket) · live web https://shadowpass.govmind.xyz · production
merchant https://shadowpass-merchant.onrender.com

> **Note (2026-12-17 evening):** this report ran against the previous
> 0.01 XLM pool above. Tickets were raised to 0.1 XLM later that day
> (new pool `CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME`);
> `scripts/test-50.mjs` now reads the current pool/denomination from
> `deployments/testnet.json`, so a rerun tests the 0.1 XLM pool.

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

- Proving (Groth16, depth 20, Node): n=33, min 2200ms,
  median 2408ms, max 6812ms.
- Off-chain verify (merchant-reported): n=3, min 22ms,
  median 71ms, max 89ms.
- Settlement fees observed (stroops): 279543, 279543, 279543, 279543, 279543, 279543, 190302, 101082, 190302, 101082.
- Wallets/merchants generated: merchant-main `GCUK3N…7FW5`, merchant-auto `GDXWZA…7HOO`, merchant-empty `GA472J…QRLO`, merchant-warm `GAYGL2…WKDU`, merchant-wrong (unfunded, proof binding only) `GB2ZVK…YML3`, wallet-a `GCW6BA…OUV6`, wallet-b `GDMKLJ…3YWW`, wallet-c `GAH762…2HLK`, wallet-d `GBONAH…IKGL`, wallet-e `GCQY2Q…KQMF`, wallet-unfunded `GDTOYP…4CWO`, wallet-f `GDAOIM…5YQH`, wallet-g `GCB6PQ…O2MV`, wallet-h `GBCN5R…MSQ6`, wallet-i `GDGXN6…5D4G`, wallet-j-prod `GDCIQD…QJNP`.

## Screenshots

Captured 2026-12-17 from the evening rerun (started 17:35 Lagos, again
50/50). Timings/fees vary slightly per run; the table below is this run's
data. Note: rerunning `npm run test:50` rewrites this report, so this
section would need re-adding after a rerun.

![Terminal output of the test:50 rerun showing all 50 scenarios PASS](screenshots/test-50-terminal.png)

*Real terminal output of `npm run test:50`, rendered from the captured
log file.*

![README test-report section with category table and measured timings](screenshots/test-50-readme.png)

*The README "Test report" section, rendered locally from README.md for
capture.*

![Test report summary and scenarios 1-20 table with pass marks and tx links](screenshots/test-50-report-table.png)

*Excerpt of this report (summary + scenarios 1–20), rendered locally for
capture; the full 50-row table is below.*

## The 50 scenarios

| # | Scenario | Wallet(s) | Expected | Actual | Pass | Time | Tx |
|---|---|---|---|---|---|---|---|
| 1 | Generated wallet A buys 1 ticket | `GCW6BA…OUV6` | 1 deposit tx, 1 unspent ticket | 1 unspent, fee 18484089 stroops | ✅ | 8.9s | [`ebab7b3b…`](https://stellar.expert/explorer/testnet/tx/ebab7b3ba7beab5e52ba079eb8b68f64c1e562c988db6c07f7c1b4803d3813be) |
| 2 | Generated wallet B buys 10 tickets | `GDMKLJ…3YWW` | 1 deposit tx, 10 unspent | 10 unspent in 1 tx | ✅ | 11.5s | [`d945f635…`](https://stellar.expert/explorer/testnet/tx/d945f6357905482b3717f1b530234592c027ada8ea2dc9c2ea277f46a47df1ee) |
| 3 | Generated wallet C buys 32 tickets (contract cap) | `GAH762…2HLK` | 1 deposit tx at cap | 32 tickets, 1 tx | ✅ | 10.8s | [`2bf22ee1…`](https://stellar.expert/explorer/testnet/tx/2bf22ee1ba19ce7237fca17e9354dcf0a691dcefe997b66357286fec7e4b712f) |
| 4 | Generated wallet D buys 33 tickets (chunking) | `GBONAH…IKGL` | 2 deposit txs (32+1) | 33 tickets in 2 txs | ✅ | 18.4s | [`560bfdf7…`](https://stellar.expert/explorer/testnet/tx/560bfdf764e4e299f1ddc241757e959da86c78391f5d1f93e4dcb90e06e96666) [`8c6f4a4e…`](https://stellar.expert/explorer/testnet/tx/8c6f4a4ef4fa32bbf22faf4529a7e77f2c9dbe5db4784e2e07250605245a6159) |
| 5 | Generated wallet E buys 100 tickets | `GCQY2Q…KQMF` | 4 deposit txs (32+32+32+4) | 100 tickets in 4 txs, fees 163714 stroops | ✅ | 30.3s | [`89b9ab51…`](https://stellar.expert/explorer/testnet/tx/89b9ab51bd2f711b1edb0036b1d14bae8cc360a2adf047bcd1ff0c68c28e41b5) [`67d4dd9c…`](https://stellar.expert/explorer/testnet/tx/67d4dd9cf6c8bbd6e0f5ac3be13231fc4c06ca80214ab3d7bb8c0f64cc32fa8b) [`b1ca6607…`](https://stellar.expert/explorer/testnet/tx/b1ca66070397473d10f1ab5ccc28ad7afd7da54fd1158095f9e7eddbf55b5770) [`ea7d6d88…`](https://stellar.expert/explorer/testnet/tx/ea7d6d883a66d8eb2dd50c7672b5a18c4f5e9bd3aecdb62237f408b795263a02) |
| 6 | Unfunded generated wallet cannot buy | `GDTOYP…4CWO` | buyTickets rejects, no tickets activated | rejected: Account not found: GDTOYPG4XNEUF3KYIHGFL7DYXUDLLCWK6UGCEE2FGNOEY4OW7SEI4CWO | ✅ | 0.1s | — |
| 7 | Export backup from B, import into fresh client F | `GDMKLJ…3YWW`, `GDAOIM…5YQH` | all B tickets imported | imported 10 tickets into GDAOIM…5YQH's store | ✅ | 3.2s | — |
| 8 | Tampered backup is rejected | `GDMKLJ…3YWW` | integrity check throws | rejected: ticket backup failed integrity check (commitment/nullifier mismatch) | ✅ | 0.0s | — |
| 9 | No-tickets wallet fetch fails with NoTicketsError | `GCB6PQ…O2MV` | typed error, nothing spent | NoTicketsError (no_tickets) | ✅ | 4.9s | — |
| 10 | Cold tree sync root matches contract (wallet H) | `GBCN5R…MSQ6` | synced root == latest_root | 1274 leaves, root 2f4b19fd4767… matches | ✅ | 7.7s | — |
| 11 | Sync after another wallet deposits (I buys 3, H resyncs) | `GBCN5R…MSQ6`, `GDGXN6…5D4G` | H sees +3 leaves, root matches | leaves 1274 -> 1277, root matches | ✅ | 9.6s | [`0fbf8702…`](https://stellar.expert/explorer/testnet/tx/0fbf8702ff1b7945d0fb6c0f3c759f6d84476d59123340ed18867a88effe483d) |
| 12 | Spent ticket cannot be spent again locally (A pays, then no tickets) | `GCW6BA…OUV6` | first pay ok, second fetch NoTicketsError | paid once (proof 090d857bdfcb…), then NoTicketsError | ✅ | 3.7s | — |
| 13 | Unpaid request returns x402 v2 402 challenge | `GCUK3N…7FW5` | 402 + PAYMENT-REQUIRED header + shadow-pass accept | 402, scheme=shadow-pass, amount=100000, resource=http://127.0.0.1:45369/ask | ✅ | 0.0s | — |
| 14 | Wallet B pays for 1 question | `GDMKLJ…3YWW` | 200 + answer + disclaimer + receipt | 200, proof a6d65736f6c8…, prove 2344ms, verify 71ms | ✅ | 3.1s | — |
| 15 | Wallet B pays for 3 questions in a row | `GDMKLJ…3YWW` | 3×200, distinct nullifiers | 3 paid, 3 distinct nullifiers | ✅ | 8.8s | — |
| 16 | Wallet E pays for 5 questions | `GCQY2Q…KQMF` | 5×200 | 5 paid | ✅ | 14.9s | — |
| 17 | Replayed payment header is rejected | `GDMKLJ…3YWW` | 402 nullifier_reused, counter +1 | 402 nullifier_reused, reusedBlocked 0 -> 1 | ✅ | 0.0s | — |
| 18 | Same proof with tampered body is rejected | `GDMKLJ…3YWW` | 402 request_hash_mismatch | 402 request_hash_mismatch | ✅ | 0.0s | — |
| 19 | Proof made for a different merchant is rejected | `GCQY2Q…KQMF`, `GB2ZVK…YML3` | 402 invalid_proof | 402 invalid_proof (merchant binding) | ✅ | 2.8s | — |
| 20 | Unknown root is rejected | `GCQY2Q…KQMF` | 402 unknown_root | 402 unknown_root | ✅ | 2.8s | — |
| 21 | Malformed payment header is rejected | `GCUK3N…7FW5` | 402 malformed_payment | 402 malformed_payment | ✅ | 0.0s | — |
| 22 | Legacy X-PAYMENT header is accepted | `GDMKLJ…3YWW` | 200 via legacy header | 200, header X-PAYMENT | ✅ | 2.8s | — |
| 23 | Concurrent spends from one wallet use distinct tickets | `GCQY2Q…KQMF` | 3 parallel pays, 3 distinct nullifiers | 3 parallel 200s, distinct nullifiers | ✅ | 8.0s | — |
| 24 | Two wallets interleaved stay unlinkable to merchant | `GDMKLJ…3YWW`, `GCQY2Q…KQMF` | both pay, stats payer=unknown | both paid, payer=unknown, distinct nullifiers | ✅ | 5.8s | — |
| 25 | Merchant stats counters move exactly with traffic | `GDMKLJ…3YWW` | requests +2, validProofs +1, waiting +1 per paid fetch | requests 42->44, valid 16->17, waiting 16->17 | ✅ | 2.9s | — |
| 26 | CORS preflight from production origin | `GCUK3N…7FW5` | 204 + allow-origin echo + payment headers allowed | 204, origin echoed, payment-signature allowed | ✅ | 0.0s | — |
| 27 | Payment terms mismatch is rejected | `GCQY2Q…KQMF` | 402 payment_terms_mismatch | 402 payment_terms_mismatch | ✅ | 2.8s | — |
| 28 | Suggested questions carry the canned-answer disclaimer | `GCUK3N…7FW5` | questions + disclaimer mentioning canned/not medical advice | 6 questions, disclaimer present | ✅ | 0.0s | — |
| 29 | Auto-settle fires at threshold 3 (merchant-auto) | `GCQY2Q…KQMF`, `GDXWZA…7HOO` | 3 pays settle without manual trigger | auto-settled, batches=1, earned=0.03 XLM | ✅ | 15.2s | [`de399994…`](https://stellar.expert/explorer/testnet/tx/de3999946d40c1999ab95555973a3ffc5d8976c26b56e650680244addb60dd71) |
| 30 | Settle with empty queue is a no-op | `GA472J…QRLO` | settled=0, no tx | settled 0, waiting 0 | ✅ | 0.0s | — |
| 31 | Production merchant 402 resource URL is https | `GCUJWB…CDTF` | 402 with https resource URL (trust proxy fix) | 402, resource=https://shadowpass-merchant.onrender.com/ask | ✅ | 0.3s | — |
| 32 | Production merchant health reports production payTo + pool | `GCUJWB…CDTF` | ok=true, payTo and pool match | ok, payTo GCUJWB…CDTF, pool CBTZOQ…3EY2 | ✅ | 0.1s | — |
| 33 | Manual settle drains queue in batches of ≤3 | `GCUK3N…7FW5` | waiting 0, every batch count ≤3, merchant paid | settled 17 proofs in 6 batches (3+3+3+3+3+2), earned 0.17 XLM | ✅ | 28.2s | [`362a10c4…`](https://stellar.expert/explorer/testnet/tx/362a10c4f59eec7a0df6dd102a679344739345e900cc405f4e4c7ae6320b2fb8) [`904805f1…`](https://stellar.expert/explorer/testnet/tx/904805f1196086853284f5acae06c22ace2cfc72797b47d2cb4169b2a1953165) [`f15fbe22…`](https://stellar.expert/explorer/testnet/tx/f15fbe2289384ebf32375b1012d848f87b85e2e8edab3a2820ac687541ba8ed0) [`337aeab6…`](https://stellar.expert/explorer/testnet/tx/337aeab66380147aaa58d30218a0100f303552458e22166282d2d101e3c350cc) [`6d85bbe5…`](https://stellar.expert/explorer/testnet/tx/6d85bbe575b6d389cf6aa13d3549dff756915d09ff99353f84b449a28d2e3287) [`6054f97f…`](https://stellar.expert/explorer/testnet/tx/6054f97f609a49fba5cf07ae41dc08f15885c0ff4f422418c9880af93c244b7b) |
| 34 | Settle batch of exactly 1 | `GDMKLJ…3YWW`, `GCUK3N…7FW5` | 1 proof, 1 batch tx | batch of 1, fee 101082 stroops | ✅ | 5.6s | [`52d2cb48…`](https://stellar.expert/explorer/testnet/tx/52d2cb487a6d0e05c30b50e5c21f1f75b318e61af9344b8de082591a54d1438c) |
| 35 | Settle batch of exactly 2 | `GCQY2Q…KQMF`, `GCUK3N…7FW5` | 2 proofs, 1 batch tx | batch of 2, fee 190302 stroops | ✅ | 10.0s | [`0e4a2314…`](https://stellar.expert/explorer/testnet/tx/0e4a2314faaf229d923a1a917f2309b3f312a2779b614cbd26335b2b472ccece) |
| 36 | Double-settle same proof on-chain is rejected | `GCQY2Q…KQMF`, `GCUK3N…7FW5` | second redeem simulation fails NullifierAlreadySpent | first redeem paid, second rejected: NullifierAlreadySpent | ✅ | 4.4s | [`cb84f805…`](https://stellar.expert/explorer/testnet/tx/cb84f805b9223bf7c3fca47a89f9994c3e41feba49c7143d1e378896577da5d7) |
| 37 | Batch with one bad proof fails atomically | `GCQY2Q…KQMF`, `GCUK3N…7FW5` | simulation fails, good nullifier stays unspent | atomic failure (InvalidProof), good ticket still unspent on-chain | ✅ | 3.2s | — |
| 38 | is_spent true for settled, false for unspent | `GCQY2Q…KQMF` | on-chain nullifier set answers both ways | settled=true, unspent=false | ✅ | 0.4s | — |
| 39 | is_known_root true for latest, false for random | — | recent-roots ring answers both ways | latest 06ec9161eca7… known, random unknown | ✅ | 0.5s | — |
| 40 | Stats, latest_root and deposit events agree | — | leaves == nextLeafIndex, tree root == latest_root | 1277 deposits, 141 redeemed, 1277 event leaves, roots agree | ✅ | 2.0s | — |
| 41 | Poseidon JS outputs match shared test vectors | — | all vectors exact (Rust/circuit side covered by cargo tests) | 4/4 Poseidon vectors exact | ✅ | 0.0s | — |
| 42 | merchantHash matches shared vectors | — | all vectors exact | 4/4 merchantHash vectors exact | ✅ | 0.0s | — |
| 43 | requestHash matches shared vectors | — | all vectors exact | 3/3 requestHash vectors exact | ✅ | 0.0s | — |
| 44 | Verifier warm-up: cold vs warm verify timing | `GAH762…2HLK`, `GAYGL2…WKDU` | first paid verify after warmUp well under cold 4,994ms | fresh-process dummy verify cold=599ms warm=3ms; merchant boot warmUp=3ms; first real verify=89ms (production cold was 4,994ms before warm-up) | ✅ | 5.8s | — |
| 45 | Tampered proof fails off-chain verification | `GCQY2Q…KQMF` | snarkjs verify returns false | valid proof verifies, tampered proof rejected | ✅ | 2.7s | — |
| 46 | All 5 web routes return 200 | — | /, /app, /app/demo, /app/merchant, /app/chain = 200 | /=200 /app=200 /app/demo=200 /app/merchant=200 /app/chain=200 | ✅ | 2.6s | — |
| 47 | Prover circuit assets serve from production web | — | wasm + zkey 200, >1MB each | ticket_spend.wasm 1.8MB, ticket_spend.zkey 5.2MB | ✅ | 3.3s | — |
| 48 | Production merchant stats shape + payer unknown | `GCUJWB…CDTF` | stats fields present, payer=unknown | requests=1 valid=0 waiting=0 batches=0 payer=unknown | ✅ | 0.4s | — |
| 49 | OG image, favicon and manifest serve | — | og.png, icon, manifest = 200 | /og.png=200 /icon.png=200 /manifest.webmanifest=200 | ✅ | 0.6s | — |
| 50 | Production paid flow: generated wallet buys 3, pays 3, auto-settles | `GDCIQD…QJNP`, `GCUJWB…CDTF` | 3 paid on production merchant, batch settles | bought 3, paid 3 on production, batches 0 -> 1, lastVerifyMs=22 | ✅ | 25.6s | [`a105b6d5…`](https://stellar.expert/explorer/testnet/tx/a105b6d590b74bfcd154424813f60af0e62a902ffc1cf996cfdf14877af4cb14) [`2558d516…`](https://stellar.expert/explorer/testnet/tx/2558d516a04004927783daf7a109d2d1e1529686371a42805c9f5e41e0c7a182) |

Existing suites are run separately and are not part of the 50:
`npm test` (root unit/integration), `npm run test -w @shadowpass/web`,
and the pool contract's cargo tests.
