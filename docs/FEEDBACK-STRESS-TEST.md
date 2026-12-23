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

**48/48 cases passed.** No new defects found.
For its stated job at hackathon scale, it works: an agent can buy
tickets in bulk, pay many requests concurrently without revealing its
wallet, the merchant answers without a per-request chain
transaction (single-request verify ~100ms; seconds under concurrent
load, below) and settles a
50+-proof backlog in batches of 3, replay/double-spend/forgery are
rejected under concurrent fire, and the payload, merchant stored
state and settlement transaction carry no payer identifier I could
find. The ceilings are real and mostly documented: proving ~2458ms
per request on the payer side, settlement capped at 3 proofs/tx
(~0.6 proofs/s drain measured),
a 64-root ring that deposit load can evict proofs from (forced and
reproduced), the two-merchant settlement race, and the ephemeral-queue
wipe window (both reproduced exactly as disclosed). Nothing here
breaks the judge flow before the Dec 29 deadline. History: the first
run (2026-12-23 morning) was 46/48 — dead-RPC merchant returned 500
(#32) and the server README omitted validateRequest (#42), plus
misleading failure errors (#31/#34). I fixed those the same day
(commit a8eaaa8, see Fixes applied) and this rerun is the result.

## Measurements (this run, testnet, this host)

| What | Measured |
| --- | --- |
| Proving (n=86) | min 2032ms / p50 2458ms / p95 32752ms / max 34808ms |
| 12 concurrent paid, same wallet | wall 32719ms, prove p50 26574ms |
| 16 concurrent paid, 8 wallets | wall 41320ms incl. proving |
| 24 pre-proved concurrent at merchant | wall 3509ms, latency p50 3224ms / p95 3403ms |
| Backlog drain | 53 proofs / 18 batches in 88137ms; fees 2424527 stroops (45746/proof) |
| Tree sync, snapshot+events | 1471ms |
| Tree sync, events only | 2978ms |
| Buy 128 tickets | 28311ms, 4 deposit txs, fees 191446 stroops |
| Root eviction | 65 deposit txs in 130297ms evicted a proof root |
| Invalid-proof flood | 40 forged + 1 valid: valid served in 2394ms, wall 2507ms |
| Unpaid 402 flood | 100 concurrent, wall 247ms, p95 230ms |
| Pool | 2034 -> 2272 leaves, redeemed 330 -> 415, nominal unspent 1857 |
| Production merchant /health | 501ms (warm) |
| Live snapshot | 1610 leaves, 5.7h old at check |

Settlement fees by batch size this run (stroops):
batch of 1: n=3 p50 53695 max 53695; batch of 2: n=2 p50 95528 max 95528; batch of 3: n=19 p50 137023 max 137023.

## Findings

No case failed. The documented-limit reproductions below are the findings that matter.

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
  p50 was 26574ms (vs ~2.5s serial); 16 from 8 wallets
  in one process took 41320ms wall. Separate agent
  processes/machines parallelise; one SDK process does not — snarkjs
  proving plus a tree sync per proof serialise on CPU. An agent fleet
  should run one process per agent or queue proofs deliberately.
- **Merchant latency under concurrent load (#7):** 24 pre-proved
  requests concurrently: latency p50 3224ms / p95
  3403ms. The README's "answers in milliseconds /
  verify 31-64ms" is a single-request figure; under concurrency,
  pairing verification and RPC simulations queue up to seconds. Still
  far faster than on-chain-per-request, but not milliseconds at load.
- **Auto-settle batch fragmentation (#9):** threshold-3 auto-settle
  settled 9 proofs in 6 batches (mostly singles)
  because each arrival past threshold triggers settlement of whatever
  is waiting. Correct, but fees per proof are worse than full batches
  of 3; a short settle delay would batch better.
- **Concurrent deposit contention (#37):** 52 deposit
  attempts from 5 distinct wallets failed under concurrency and
  needed retries — deposits serialise on pool contract storage.
- **Anonymity-set headline (#48):** nominal unspent count includes
  the 240 seed tickets and stress tickets with discarded secrets.
  Disclosed in the README, but the effective set hiding a real
  spender is smaller than the headline number.
- **Failure-path errors (#31/#33/#34), fixed 2026-12-23:** dead RPC
  now rejects as typed rpc_unavailable (the SDK's getAccount collapses
  transport failure into "Account not found"; the client probes RPC
  health to tell them apart), an unfunded wallet is account_not_found,
  and a low-balance buy is insufficient_balance — pre-checked before
  any pending ticket is persisted, so failed buys leave no dead
  pending tickets. All three reproduced clean in cases #31/#33/#34
  of this rerun.

## Ceilings — what breaks first as load grows

1. **Payer proving (~2458ms p50)** is the per-request floor for an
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
6. **Tree sync** grows with pool leaves (1471ms snapshot /
   2978ms events at ~2272 leaves); snapshot keeps cold
   sync bounded after RPC retention ages out.

## Cases

| # | Group | Case | Result | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Scale & throughput | Buy 128 tickets in one call (chunked deposits) | PASS | 128 tickets (64+64, 4 txs) in 28311ms, deposit fees 191446 stroops |
| 2 | Scale & throughput | Fresh-wallet tree sync from published snapshot + newer events | PASS | snapshot 1610 leaves (generated 2026-12-23T09:59:41.789Z) + events -> 2162 leaves, root verified in 1471ms |
| 3 | Scale & throughput | Fresh-wallet tree sync from deposit events only (no snapshot) | PASS | events-only sync to 2162 leaves, root verified in 2978ms |
| 4 | Scale & throughput | Spend newest ticket of a 64-ticket wallet (manual proof) | PASS | leaf 2161 spent, prove 2340ms, merchant answered in 469ms |
| 5 | Scale & throughput | 12 concurrent paid requests, same wallet (client.fetch) | PASS | 12/12 in 32719ms wall; prove p50 26574ms p95 29020ms (parallel proving on this host) |
| 6 | Scale & throughput | 16 concurrent paid requests from 8 distinct wallets | PASS | 16/16 from 8 wallets in 41320ms wall (incl. proving); per-request p50 40674ms p95 41320ms |
| 7 | Scale & throughput | 24 pre-proved requests submitted concurrently (merchant verify under load) | PASS | 24/24 in 3509ms wall; merchant latency p50 3224ms p95 3403ms max 3501ms; waiting=53 lastVerifyMs=92 |
| 8 | Scale & throughput | Settlement backlog drain (50+ queued proofs, batches of 3) | PASS | 53 proofs in 18 batches drained in 88137ms (0.6 proofs/s settlement); fees 2424527 stroops = 45746/proof (4.6% of ticket); earned=5.3 XLM; balance delta=50575473 stroops |
| 9 | Scale & throughput | Auto-settle under sustained load (threshold 3 + 2s sweep) | PASS | 9 paid + auto-settled in 6 batches, earned=0.9 XLM, total 35874ms, no manual settle |
| 10 | Scale & throughput | Merchant restart mid-backlog: boot settle drains restored queue | PASS | boot settle paid 6/6 restored proofs; replay after restart rejected nullifier_reused; earned=0.6 XLM |
| 11 | Scale & throughput | Merchant stats accuracy after load | PASS | validProofs=53, earned=5.3 XLM, waiting=0, batches=18, payer=unknown — stats match submitted load exactly |
| 12 | Scale & throughput | Oldest ticket of a large wallet still spends after newer spends | PASS | oldest remaining leaf 2128 spent fine (newest was leaf 2161) |
| 13 | Privacy fitness | Payment payload contains no payer identity | PASS | payload keys=[nullifierHash,proof,requestHash,root]; header contains no payer address, ticket secret or commitment (checked all four) |
| 14 | Privacy fitness | Merchant stored state + logs contain no payer identity | PASS | queue item fields=[id,nullifierHash,root,requestHash,proof,proofHash,merchant,amountStroops,receivedAt,status]; no payer address/secret/commitment in stored state; stats payer=unknown. (IP/timing are transport metadata — see doc) |
| 15 | Privacy fitness | Two spends, same wallet, same question: what can merchant link? | PASS | nullifier+proof differ; root same (no deposit between spends), requestHash same (same question) — merchant sees two anonymous payments for the same question, nothing tying them to one wallet |
| 16 | Privacy fitness | Two spends, same wallet, different questions | PASS | nullifier, proof and requestHash all differ; shared fields are only root/merchantHash (pool + merchant, not payer) |
| 17 | Privacy fitness | Chain observer: settlement tx carries no deposit identifier | PASS | settlement tx 3e9b19d262c1… envelope: merchant key present, payer key absent, ticket commitment absent |
| 18 | Privacy fitness | Nullifier uniqueness across all local merchants so far | PASS | 74 queued/settled proofs across 3 merchants, 0 duplicate nullifiers |
| 19 | Privacy fitness | Timing / IP / anonymity-set caveats are disclosed where users read | PASS | all six caveats present in README honest limits: timing, ip, anonymitySet, seedDisclosed, race, rootHistory |
| 20 | Privacy fitness | Proof binding: swapped body and wrong merchant both rejected, ticket not burned | PASS | body swap -> request_hash_mismatch; other merchant -> invalid_proof; same proof then accepted by right merchant (failed attempts burn nothing) |
| 21 | Privacy fitness | Replay of a settled proof to same and other merchant | PASS | settled proof replay: same merchant 402 nullifier_reused, other merchant 402 nullifier_reused |
| 22 | Adversarial | Same ticket fired 10x concurrently at same merchant | PASS | exactly 1 served, 9 rejected nullifier_reused under concurrent identical replay |
| 23 | Adversarial | Same ticket to two merchants concurrently (documented settlement race) | PASS | both merchants served the same ticket; first settler paid, second's proof dropped at settlement (NullifierAlreadySpent isolation) — documented race reproduced exactly as disclosed |
| 24 | Adversarial | 20 concurrent forged proofs (random nullifiers, copied proof) | PASS | 20/20 forged rejected invalid_proof, queue unchanged; genuine proof still accepted after |
| 25 | Adversarial | Invalid-proof flood (40 concurrent) with a valid request inside it | PASS | 40 forged rejected, valid served in 2394ms inside flood (wall 2507ms); no rate limiting exists — each forged proof costs merchant a pairing verify + 2 RPC simulations |
| 26 | Adversarial | 50 concurrent malformed payment headers | PASS | 50/50 malformed -> 402 JSON (malformed_payment, payment_required); merchant responsive, waiting=2 |
| 27 | Adversarial | Empty question + oversized body spot-check (post-fix) | PASS | empty q -> 400 pre-payment; 1.1MB body -> 413 JSON; nothing queued |
| 28 | Adversarial | 100 concurrent unpaid 402 challenges | PASS | 100/100 402 in 247ms wall; latency p50 131ms p95 230ms (each challenge persists queue counters to disk) |
| 29 | Adversarial | Settle endpoint exposure: default on (demo), off when configured | PASS | default merchant: unauthenticated POST /__shadowpass/settle succeeds (documented demo convenience, only pays merchant); settleEndpoint:false correctly 404s |
| 30 | Failure & recovery | Queue file wiped on restart (Render ephemeral disk): documented loss window | PASS | merchant served the ticket, lost the queued proof on wipe, served the SAME ticket again after restart and was paid once — exactly the documented ~60s ephemeral-queue window, reproduced |
| 31 | Failure & recovery | Dead RPC endpoint: client tree sync error quality | PASS | sync rejected in 5ms: [rpc_unavailable] Stellar RPC endpoint unreachable (https://127.0.0.1:9): getAccount(GA2V4DD34UC4EOBFHN5PAR4B2KRFCE4JWPIHTZCFF5BNHE2MFSXDFBPB) failed and the RPC health probe als |
| 32 | Failure & recovery | Dead RPC endpoint: merchant paid-request behaviour | PASS | dead RPC -> HTTP 503 in 41ms; ticket not burned |
| 33 | Failure & recovery | Unfunded wallet cannot buy | PASS | rejected (account GCJEDVEN3LIVRDOOAKZPS6ARZ64KDOHT2QUDESIBS3JLHZN4WXFZVHYK not found on-chain — it h); 0 unspent, 0 dead pending ticket left in store |
| 34 | Failure & recovery | Low-balance wallet buying more than it can afford | PASS | ~1.2 XLM wallet buying 20 tickets rejected (insufficient balance to buy 20 ticket(s): wallet GBRKPMRN2T674PECLUPAJQBFMRWLHAJDVIXYGXWG3); 0 unspent, 0 pending left |
| 35 | Failure & recovery | Snapshot missing (loader returns null): event-only fallback | PASS | no snapshot -> event sync to 2194 leaves, root verified |
| 36 | Failure & recovery | Corrupt snapshot spot-check (post-fix fallback) | PASS | corrupt snapshot ignored, event sync verified root (Dec 21 fix holds under stress run) |
| 37 | Failure & recovery | Root-ring eviction forced: 65 real deposit txs between proof and submit | PASS | 65 deposit txs in 130297ms (52 concurrent-deposit attempts failed and were retried — distinct wallets contend on pool storage) evicted the proof's root from the 64-root ring; stale proof -> 402 unknown_root (merchant never served it, so no loss here — loss needs serve-then-delay-settle); same ticket re-proved at new root -> 200 |
| 38 | Failure & recovery | Settlement after eviction pressure + stats still consistent | PASS | settled 1 queued proofs post-eviction; pool now 2259 leaves / 411 redeemed (start 2034/330) |
| 39 | SDK fitness | Fresh Express app from @shadowpass/server README usage only | PASS | README-shaped server (price/payTo/pool/asset/vk/settler/queueFile) served custom /paid route on first proof; stats payer=unknown validProofs=1 |
| 40 | SDK fitness | Fresh client script from @shadowpass/client README usage only | PASS | README-shaped client paid fresh SDK merchant: status 200, settlement=pending, prove 2844ms, 41 tickets left |
| 41 | SDK fitness | CLI agent end-to-end (--replay) against local merchant | PASS | CLI agent bought tickets, paid 3 questions (payer hidden), replay blocked, settled with balance delta printed |
| 42 | SDK fitness | SDK READMEs alone are enough for a safe integration | PASS | all six integration-safety topics covered in package READMEs |
| 43 | Production smoke | Live site routes | PASS | / 200 797ms; /app 200 164ms; /app/demo 200 134ms; /app/merchant 200 161ms; /app/chain 200 107ms |
| 44 | Production smoke | Production merchant health + stats (light, no load) | PASS | /health ok in 501ms on current pool, waiting=0; stats denomination=1000000 payer=unknown |
| 45 | Production smoke | Live leaf snapshot freshness | PASS | live snapshot 1610 leaves generated 2026-12-23T09:59:41.789Z (5.7h ago); pool at 2269 leaves — snapshot lags deposits since last daily run, events cover the gap |
| 46 | Production smoke | Production fresh-wallet buy -> ask -> replay -> settle | PASS | fresh wallet bought 3, paid production merchant (prove 2775ms, disclaimer present), replay rejected nullifier_reused, settled 1 proof(s) waiting=0 |
| 47 | Production smoke | verify:evidence re-checks headline claims | PASS | verify:evidence 25 passed, 0 failed against public sources |
| 48 | Production smoke | Pool state + anonymity set after stress | PASS | pool 2034 -> 2272 leaves, redeemed 330 -> 415, nominal unspent set 1857 (includes 240 seed + stress tickets whose secrets were discarded — effective anonymity for a real spender is smaller than the headline count) |

## Documentation freshness (claims audit)

The first run's audit found stale README numbers (482/440 headline
pool count, 41-vs-44 test counts, 51/51 badge foregrounding, client
snippet omitting snapshotUrl, server README missing the native-XLM
SAC id). Fixed 2026-12-23 in the same pass as #32/#42: headline and
Measured pool counts re-checked live and dated, badges 100/100 and
72 tests, snapshotUrl in the client snippet, SAC id + validateRequest
in the server README, load ceilings stated in Honest limits. Headline
copy ("Leave no trail") remains stronger than the qualified
honest-limits body; the qualifications are present and verified in
case #19.

## Fixes applied (2026-12-23, commit a8eaaa8)

- **#32 dead-RPC merchant 500 -> 503:** server middleware maps RPC
  transport failure to 503 {error: "rpc_unavailable",
  retryAfterSeconds: 5} + Retry-After; nullifier reservation released,
  nothing queued, same proof retryable. Unit test with real proof:
  503 while RPC down, same header 200 after recovery. Rerun case #32:
  dead RPC -> HTTP 503 in 41ms, ticket not burned.
- **#42 SDK READMEs:** server README documents validateRequest with
  the empty-question example and gives the native-XLM SAC id; client
  README snippet includes snapshotUrl. Rerun case #42 passes.
- **#31/#34 misleading errors:** typed RpcUnavailableError /
  AccountNotFoundError / InsufficientBalanceError; buy pre-checks
  balance (native-XLM pool) before persisting pending tickets; SAC
  error #10 during deposit mapped contextually. Rerun #31/#33/#34
  show the clear errors and 0 dead pending tickets.
- **README freshness:** as above.
- Suites after fixes: root 47/47 (3 new tests), web 8/8, pool 17/17
  in CI. Ceilings (concurrent proving, settlement 3/tx, no rate
  limiting) are documented limits, not changed pre-deadline.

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
- Nothing required; keep Dec 26 keep-alive and Dec 28 housekeeping checks.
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
