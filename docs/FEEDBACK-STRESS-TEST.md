# ShadowPass stress test — feedback (2026-12-23)

I stress-tested ShadowPass for fitness-for-purpose: does it work for
what it is built for — anonymous pay-per-request for AI agents/APIs on
Stellar testnet, prepaid ZK tickets, x402 `shadow-pass`, merchant
serves on proof and settles in batches — under load, concurrency,
scale, adversarial pressure and privacy scrutiny, beyond the
[100 scenarios](FEEDBACK-100-SCENARIOS.md) (100/100 after fixes).
Heavy load ran against local merchants with generated wallets on
testnet; production got only the labelled light smoke at the end.
Rerun with `npm run stress:shadowpass`
(machine-readable: [stress-shadowpass-results.json](stress-shadowpass-results.json)).

## Verdict

**46/48 cases passed.** Findings: #32, #42 (below).
For its stated job at hackathon scale, it works: an agent can buy
tickets in bulk, pay many requests concurrently without revealing its
wallet, the merchant answers without a per-request chain
transaction (single-request verify ~100ms; seconds under concurrent
load, below) and settles a
50+-proof backlog in batches of 3, replay/double-spend/forgery are
rejected under concurrent fire, and the payload, merchant stored
state and settlement transaction carry no payer identifier I could
find. The ceilings are real and mostly documented: proving ~2399ms
per request on the payer side, settlement capped at 3 proofs/tx
(~0.6 proofs/s drain measured),
a 64-root ring that deposit load can evict proofs from (forced and
reproduced), the two-merchant settlement race, and the ephemeral-queue
wipe window (both reproduced exactly as disclosed). Nothing here
breaks the judge flow before the Dec 29 deadline; the fixes worth
doing are small and listed at the end.

## Measurements (this run, testnet, this host)

| What | Measured |
| --- | --- |
| Proving (n=86) | min 1979ms / p50 2399ms / p95 34857ms / max 36856ms |
| 12 concurrent paid, same wallet | wall 32033ms, prove p50 27101ms |
| 16 concurrent paid, 8 wallets | wall 42910ms incl. proving |
| 24 pre-proved concurrent at merchant | wall 3536ms, latency p50 3309ms / p95 3474ms |
| Backlog drain | 53 proofs / 18 batches in 91722ms; fees 2332457 stroops (44009/proof) |
| Tree sync, snapshot+events | 736ms |
| Tree sync, events only | 2106ms |
| Buy 128 tickets | 25288ms, 4 deposit txs, fees 190095 stroops |
| Root eviction | 65 deposit txs in 128804ms evicted a proof root |
| Invalid-proof flood | 40 forged + 1 valid: valid served in 4954ms, wall 5108ms |
| Unpaid 402 flood | 100 concurrent, wall 282ms, p95 265ms |
| Pool | 1796 -> 2034 leaves, redeemed 245 -> 330, nominal unspent 1704 |
| Production merchant /health | 650ms (warm) |
| Live snapshot | 1610 leaves, 4.4h old at check |

Settlement fees by batch size this run (stroops):
batch of 1: n=3 p50 51936 max 52069; batch of 2: n=2 p50 92010 max 92010; batch of 3: n=19 p50 131707 max 132103.

## Findings

### [Medium] #32 Dead RPC endpoint: merchant paid-request behaviour

Expected: merchant returns a retryable 502/503 JSON (not 500), ticket not burned. Actual: FAILED: dead-RPC merchant returned HTTP 500 {"error":"internal_error"} in 6ms (expected retryable 502/503); ticket itself was not burned

### [Low] #42 SDK READMEs alone are enough for a safe integration

Expected: server README covers validateRequest + settle-endpoint protection; client README covers backup-as-cash + snapshot. Actual: FAILED: README gaps: server: validateRequest (empty-body ticket burn) — a fresh integrator following the server README puts input validation in the handler, after payment is queued

### Documented limits reproduced under stress (not new defects)

- **Two-merchant race (#23):** the same ticket was served by two
  merchants concurrently; only the first settler was paid and the
  second proof was dropped at settlement. Exactly as disclosed — at
  0.1 XLM/ticket the loss is bounded, but a merchant serving
  high-value responses on unsettled proofs carries this risk.
- **Ephemeral-queue wipe (#30):** serve, wipe queue file, restart,
  same ticket served again and paid once. The Render free-tier window
  is real; auto-settle + boot settle bound it, a paid disk removes it.
- **Root ring 64 (#37):** 65 real deposit transactions evicted a
  proof's root; the stale proof was rejected `unknown_root` before
  serving, so no loss in this shape. The loss shape is
  serve-then-delay-settlement past 64 intervening deposit txs —
  production needs a larger ring and/or faster settlement under load.
- **No rate limiting (#25/#28):** forged proofs each cost the merchant
  a Groth16 verify plus two RPC simulations, and every request
  (including unpaid 402s) persists queue counters to disk. A valid
  request still got through a 40-proof flood, but a public merchant
  needs rate limiting / a cheaper pre-filter before real traffic.
- **Concurrent proving collapses in one process (#5/#6):** 12
  concurrent paid requests from one wallet all succeeded but proving
  p50 was 27101ms (vs ~2.5s serial); 16 from 8 wallets
  in one process took 42910ms wall. Separate agent
  processes/machines parallelise; one SDK process does not — snarkjs
  proving plus a tree sync per proof serialise on CPU. An agent fleet
  should run one process per agent or queue proofs deliberately.
- **Merchant latency under concurrent load (#7):** 24 pre-proved
  requests concurrently: latency p50 3309ms / p95
  3474ms. The README's "answers in milliseconds /
  verify 31-64ms" is a single-request figure; under concurrency,
  pairing verification and RPC simulations queue up to seconds. Still
  far faster than on-chain-per-request, but not milliseconds at load.
- **Auto-settle batch fragmentation (#9):** threshold-3 auto-settle
  settled 9 proofs in 6 batches (mostly singles)
  because each arrival past threshold triggers settlement of whatever
  is waiting. Correct, but fees per proof are worse than full batches
  of 3; a short settle delay would batch better.
- **Concurrent deposit contention (#37):** 55 deposit
  attempts from 5 distinct wallets failed under concurrency and
  needed retries — deposits serialise on pool contract storage.
- **Anonymity-set headline (#48):** nominal unspent count includes
  the 240 seed tickets and stress tickets with discarded secrets.
  Disclosed in the README, but the effective set hiding a real
  spender is smaller than the headline number.
- **Misleading errors on failure paths (#31/#34):** with a dead RPC
  endpoint, client sync rejects with "Account not found" (the
  simulation-source lookup fails first), and a low-balance deposit
  surfaces as "BatchTooLarge (#10)" — that is the token contract's
  error #10 mapped through the pool's error table. Both fail safely
  (no tickets activated, nothing burned) but neither message tells
  the user what actually went wrong.
- **Dead pending tickets (#33/#34):** failed buys leave pending
  tickets in the store. Harmless (never spendable, reconciled on
  sync if a deposit did land) but they accumulate in the wallet UI
  count if not filtered.

## Ceilings — what breaks first as load grows

1. **Payer proving (~2399ms p50)** is the per-request floor for an
   agent; parallel agents parallelise it, one agent cannot go faster
   than ~2-3 requests/s serially, less in a browser.
2. **Settlement 3 proofs/tx**, sequential batches: measured drain
   ~0.6 proofs/s. A merchant serving faster than that
   accumulates unsettled exposure (race + root-ring risk grow).
3. **Root ring 64** couples settlement delay to deposit load from
   everyone, not just your customers.
4. **Merchant verify + RPC simulations per request**, no rate limit,
   queue file rewritten on every request counter — fine at demo
   scale, the first thing to harden for a public API.
5. **Render free tier**: cold starts (wake-on-page-load + keep-alive
   from Dec 26 cover judges) and the ephemeral queue window above.
6. **Tree sync** grows with pool leaves (736ms snapshot /
   2106ms events at ~2034 leaves); snapshot keeps cold
   sync bounded after RPC retention ages out.

## Cases

| # | Group | Case | Result | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Scale & throughput | Buy 128 tickets in one call (chunked deposits) | PASS | 128 tickets (64+64, 4 txs) in 25288ms, deposit fees 190095 stroops |
| 2 | Scale & throughput | Fresh-wallet tree sync from published snapshot + newer events | PASS | snapshot 1610 leaves (generated 2026-12-23T09:59:41.789Z) + events -> 1924 leaves, root verified in 736ms |
| 3 | Scale & throughput | Fresh-wallet tree sync from deposit events only (no snapshot) | PASS | events-only sync to 1924 leaves, root verified in 2106ms |
| 4 | Scale & throughput | Spend newest ticket of a 64-ticket wallet (manual proof) | PASS | leaf 1923 spent, prove 2568ms, merchant answered in 484ms |
| 5 | Scale & throughput | 12 concurrent paid requests, same wallet (client.fetch) | PASS | 12/12 in 32033ms wall; prove p50 27101ms p95 28393ms (parallel proving on this host) |
| 6 | Scale & throughput | 16 concurrent paid requests from 8 distinct wallets | PASS | 16/16 from 8 wallets in 42910ms wall (incl. proving); per-request p50 42596ms p95 42910ms |
| 7 | Scale & throughput | 24 pre-proved requests submitted concurrently (merchant verify under load) | PASS | 24/24 in 3536ms wall; merchant latency p50 3309ms p95 3474ms max 3523ms; waiting=53 lastVerifyMs=115 |
| 8 | Scale & throughput | Settlement backlog drain (50+ queued proofs, batches of 3) | PASS | 53 proofs in 18 batches drained in 91722ms (0.6 proofs/s settlement); fees 2332457 stroops = 44009/proof (4.4% of ticket); earned=5.3 XLM; balance delta=50667543 stroops |
| 9 | Scale & throughput | Auto-settle under sustained load (threshold 3 + 2s sweep) | PASS | 9 paid + auto-settled in 6 batches, earned=0.9 XLM, total 34983ms, no manual settle |
| 10 | Scale & throughput | Merchant restart mid-backlog: boot settle drains restored queue | PASS | boot settle paid 6/6 restored proofs; replay after restart rejected nullifier_reused; earned=0.6 XLM |
| 11 | Scale & throughput | Merchant stats accuracy after load | PASS | validProofs=53, earned=5.3 XLM, waiting=0, batches=18, payer=unknown — stats match submitted load exactly |
| 12 | Scale & throughput | Oldest ticket of a large wallet still spends after newer spends | PASS | oldest remaining leaf 1890 spent fine (newest was leaf 1923) |
| 13 | Privacy fitness | Payment payload contains no payer identity | PASS | payload keys=[nullifierHash,proof,requestHash,root]; header contains no payer address, ticket secret or commitment (checked all four) |
| 14 | Privacy fitness | Merchant stored state + logs contain no payer identity | PASS | queue item fields=[id,nullifierHash,root,requestHash,proof,proofHash,merchant,amountStroops,receivedAt,status]; no payer address/secret/commitment in stored state; stats payer=unknown. (IP/timing are transport metadata — see doc) |
| 15 | Privacy fitness | Two spends, same wallet, same question: what can merchant link? | PASS | nullifier+proof differ; root same (no deposit between spends), requestHash same (same question) — merchant sees two anonymous payments for the same question, nothing tying them to one wallet |
| 16 | Privacy fitness | Two spends, same wallet, different questions | PASS | nullifier, proof and requestHash all differ; shared fields are only root/merchantHash (pool + merchant, not payer) |
| 17 | Privacy fitness | Chain observer: settlement tx carries no deposit identifier | PASS | settlement tx 6c26d24c3ec0… envelope: merchant key present, payer key absent, ticket commitment absent |
| 18 | Privacy fitness | Nullifier uniqueness across all local merchants so far | PASS | 74 queued/settled proofs across 3 merchants, 0 duplicate nullifiers |
| 19 | Privacy fitness | Timing / IP / anonymity-set caveats are disclosed where users read | PASS | all six caveats present in README honest limits: timing, ip, anonymitySet, seedDisclosed, race, rootHistory |
| 20 | Privacy fitness | Proof binding: swapped body and wrong merchant both rejected, ticket not burned | PASS | body swap -> request_hash_mismatch; other merchant -> invalid_proof; same proof then accepted by right merchant (failed attempts burn nothing) |
| 21 | Privacy fitness | Replay of a settled proof to same and other merchant | PASS | settled proof replay: same merchant 402 nullifier_reused, other merchant 402 nullifier_reused |
| 22 | Adversarial | Same ticket fired 10x concurrently at same merchant | PASS | exactly 1 served, 9 rejected nullifier_reused under concurrent identical replay |
| 23 | Adversarial | Same ticket to two merchants concurrently (documented settlement race) | PASS | both merchants served the same ticket; first settler paid, second's proof dropped at settlement (NullifierAlreadySpent isolation) — documented race reproduced exactly as disclosed |
| 24 | Adversarial | 20 concurrent forged proofs (random nullifiers, copied proof) | PASS | 20/20 forged rejected invalid_proof, queue unchanged; genuine proof still accepted after |
| 25 | Adversarial | Invalid-proof flood (40 concurrent) with a valid request inside it | PASS | 40 forged rejected, valid served in 4954ms inside flood (wall 5108ms); no rate limiting exists — each forged proof costs merchant a pairing verify + 2 RPC simulations |
| 26 | Adversarial | 50 concurrent malformed payment headers | PASS | 50/50 malformed -> 402 JSON (malformed_payment, payment_required); merchant responsive, waiting=2 |
| 27 | Adversarial | Empty question + oversized body spot-check (post-fix) | PASS | empty q -> 400 pre-payment; 1.1MB body -> 413 JSON; nothing queued |
| 28 | Adversarial | 100 concurrent unpaid 402 challenges | PASS | 100/100 402 in 282ms wall; latency p50 146ms p95 265ms (each challenge persists queue counters to disk) |
| 29 | Adversarial | Settle endpoint exposure: default on (demo), off when configured | PASS | default merchant: unauthenticated POST /__shadowpass/settle succeeds (documented demo convenience, only pays merchant); settleEndpoint:false correctly 404s |
| 30 | Failure & recovery | Queue file wiped on restart (Render ephemeral disk): documented loss window | PASS | merchant served the ticket, lost the queued proof on wipe, served the SAME ticket again after restart and was paid once — exactly the documented ~60s ephemeral-queue window, reproduced |
| 31 | Failure & recovery | Dead RPC endpoint: client tree sync error quality | PASS | sync rejected in 2ms: [Error] Account not found: GBSJA4RORISHCAHATKX6HAHDUSOBWZWLUFKQZCWGLQQVW7URQLRT7YVH |
| 32 | Failure & recovery | Dead RPC endpoint: merchant paid-request behaviour | **FAIL** | FAILED: dead-RPC merchant returned HTTP 500 {"error":"internal_error"} in 6ms (expected retryable 502/503); ticket itself was not burned |
| 33 | Failure & recovery | Unfunded wallet cannot buy | PASS | rejected (Account not found: GAOQKZQY6YF6QBM625W2I2HO5IR34P5OARN64IH7DU4QPRKKGKRERTU4); 0 unspent, 1 dead pending ticket left in store |
| 34 | Failure & recovery | Low-balance wallet buying more than it can afford | PASS | ~1.2 XLM wallet buying 20 tickets rejected (pool.deposit failed: BatchTooLarge (#10)); 0 unspent, 20 pending left |
| 35 | Failure & recovery | Snapshot missing (loader returns null): event-only fallback | PASS | no snapshot -> event sync to 1956 leaves, root verified |
| 36 | Failure & recovery | Corrupt snapshot spot-check (post-fix fallback) | PASS | corrupt snapshot ignored, event sync verified root (Dec 21 fix holds under stress run) |
| 37 | Failure & recovery | Root-ring eviction forced: 65 real deposit txs between proof and submit | PASS | 65 deposit txs in 128804ms (55 concurrent-deposit attempts failed and were retried — distinct wallets contend on pool storage) evicted the proof's root from the 64-root ring; stale proof -> 402 unknown_root (merchant never served it, so no loss here — loss needs serve-then-delay-settle); same ticket re-proved at new root -> 200 |
| 38 | Failure & recovery | Settlement after eviction pressure + stats still consistent | PASS | settled 1 queued proofs post-eviction; pool now 2021 leaves / 326 redeemed (start 1796/245) |
| 39 | SDK fitness | Fresh Express app from @shadowpass/server README usage only | PASS | README-shaped server (price/payTo/pool/asset/vk/settler/queueFile) served custom /paid route on first proof; stats payer=unknown validProofs=1 |
| 40 | SDK fitness | Fresh client script from @shadowpass/client README usage only | PASS | README-shaped client paid fresh SDK merchant: status 200, settlement=pending, prove 3018ms, 41 tickets left |
| 41 | SDK fitness | CLI agent end-to-end (--replay) against local merchant | PASS | CLI agent bought tickets, paid 3 questions (payer hidden), replay blocked, settled with balance delta printed |
| 42 | SDK fitness | SDK READMEs alone are enough for a safe integration | **FAIL** | FAILED: README gaps: server: validateRequest (empty-body ticket burn) — a fresh integrator following the server README puts input validation in the handler, after payment is queued |
| 43 | Production smoke | Live site routes | PASS | / 200 415ms; /app 200 96ms; /app/demo 200 277ms; /app/merchant 200 203ms; /app/chain 200 241ms |
| 44 | Production smoke | Production merchant health + stats (light, no load) | PASS | /health ok in 650ms on current pool, waiting=0; stats denomination=1000000 payer=unknown |
| 45 | Production smoke | Live leaf snapshot freshness | PASS | live snapshot 1610 leaves generated 2026-12-23T09:59:41.789Z (4.4h ago); pool at 2031 leaves — snapshot lags deposits since last daily run, events cover the gap |
| 46 | Production smoke | Production fresh-wallet buy -> ask -> replay -> settle | PASS | fresh wallet bought 3, paid production merchant (prove 2270ms, disclaimer present), replay rejected nullifier_reused, settled 1 proof(s) waiting=0 |
| 47 | Production smoke | verify:evidence re-checks headline claims | PASS | verify:evidence 25 passed, 0 failed against public sources |
| 48 | Production smoke | Pool state + anonymity set after stress | PASS | pool 1796 -> 2034 leaves, redeemed 245 -> 330, nominal unspent set 1704 (includes 240 seed + stress tickets whose secrets were discarded — effective anonymity for a real spender is smaller than the headline count) |

## Documentation freshness (claims audit)

The core claims tested above held, but a read-only audit of the
README/package READMEs found stale numbers a judge could trip on
(flagged, not rewritten, in this run):

- Headline pool count "482 deposited, 42 redeemed, 440 unspent"
  (re-checked 2026-12-18) sits above a 1,610-leaf snapshot line
  (2026-12-21); live pool was 2,034 leaves after this stress run.
  Dated, but "Pool right now" wording overclaims.
- Run-it-yourself comment says `npm test` is 41 tests; measured
  table says 44/44 root. Scenario badge foregrounds 51/51 while
  100/100 (2026-12-21) is further down.
- Client README usage snippet omits `snapshotUrl` (prose explains
  it) — a fresh cold client copy-pasting the snippet is the most
  likely fresh-user sync failure now that early deposits age out
  of RPC retention. Server README never gives the native-XLM SAC
  id a fresh integrator needs for `asset`.
- Headline copy ("Leave no trail", "unlinkable") is stronger than
  the qualified honest-limits body; the qualifications are present
  and were verified in case #19, but the headline alone overstates.

## What was not tested

Mainnet or real funds; a security audit of the circuit/contract;
Freighter against the real extension (still unverified, disclosed);
browser proving under load (Node proving measured here; browser
2.2-3.0s previously); sustained multi-hour load or RPC rate-limit
behaviour of the public Soroban endpoint; a malicious merchant
(serving wrong answers is out of scope for a payment scheme);
traffic-analysis resistance beyond field inspection (timing/IP
caveats are documented, not solved).

## Recommendations

Before Dec 29 (small, low-risk):
- Fix #32 (Dead RPC endpoint: merchant paid-request behaviour).
- Fix #42 (SDK READMEs alone are enough for a safe integration).
- Keep the daily snapshot Action healthy; it is the cold-sync lifeline.

Post-hackathon:
- Larger root history (256-1024) and/or settle-on-serve for
  high-value responses; parallel settlement batches from multiple
  settler accounts if the contract allows.
- Rate limiting + cheaper forged-proof pre-filter; queue persistence
  that does not rewrite the whole file per request.
- Paid hosting with a persistent disk for the merchant queue.
- Proper trusted-setup ceremony and an audit before any real funds;
  USDC denomination via constructor config once a faucet path exists.
