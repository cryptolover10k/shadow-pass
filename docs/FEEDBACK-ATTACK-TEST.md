# ShadowPass adversarial attack test — feedback (2026-12-28)

I tried to break ShadowPass at the things it is meant to prevent:
linking a payer to a request, spending without paying, spending one
ticket twice, draining or stealing settlement, and abusing the
merchant/client edges. 40 numbered attacks against local merchants
with generated testnet wallets, settling against the live testnet
pool contract; production got one light health/site smoke only (no
paid production flow — that was already verified 2026-12-28). This
follows the [100 scenarios](FEEDBACK-100-SCENARIOS.md) (100/100 after
fixes) and the [stress test](FEEDBACK-STRESS-TEST.md) (48/48).
Rerun with `npm run attack:shadowpass`
(machine-readable: [attack-shadowpass-results.json](attack-shadowpass-results.json)).

## Verdict

**33 held, 7 documented limits reproduced, 0 broke.**
Nothing I tried let me spend without paying, spend one ticket
twice at the same merchant, steal another merchant's settlement, or
link a spend to its deposit. The attacks that "worked" are the limits
already disclosed in the README, reproduced here with prices attached:
the two-merchant settlement race, the ephemeral-queue wipe window,
root-ring eviction griefing, backup-file-as-cash, and network
metadata visibility.

Headlines:

- **Front-run / settlement theft (#27, #28, #34):** a copied victim
  proof cannot be redeemed to the attacker (the contract recomputes
  merchantHash from the merchant argument), cannot be replayed at
  another merchant, and cannot even be force-settled to the right
  merchant by a third party (merchant.require_auth). Harvested proofs
  are worthless to anyone except the merchant they name.
- **Linkability (#1-#7):** the payload, merchant queue file, stats,
  logs and error responses carry no payer address, secret, commitment
  or leaf index. Two spends from one wallet share at most a Merkle
  root (a tree-state time window); the anonymity set at that root was
  2262 nominally unspent tickets
  (2744 leaves, 482 redeemed,
  including seed/discarded tickets, so effectively smaller). Timing
  and IP/UA remain visible — disclosed, not solved.
- **Double-spend (#18-#24):** 10-way concurrent replay served exactly
  1; sequential replay, re-proved replay and mutated-body replay all
  rejected; post-settlement replay rejected from the on-chain spent
  set. The two ways to get two answers for one ticket are the
  documented ones: show it to two merchants before either settles
  (#22), or catch a merchant whose queue file was wiped on restart
  (#23). Both pay out exactly once.

## Setup and method

- Victim wallet bought 48 tickets, attacker wallet 8 (testnet,
  0.1 XLM each); merchants M/M2 plus throwaway evil/wipe/lying-RPC
  merchants ran locally; all settlement hit the real pool contract
  `CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME`.
- Mutations reuse one valid proof (failed attempts release the
  nullifier reservation, verified by spending it for real in #18), so
  the run stays cheap: 11 tracked pre-proofs,
  mean 2468ms each (plus a handful of direct
  re-proofs inside individual attacks).
- Pool during the run: 2688 -> 2745 leaves,
  482 -> 496 redeemed.
  Runtime 201s.
- Production smoke: merchant /health HTTP 200 in
  466ms, site HTTP 200 in
  503ms. No paid production flow, no root
  eviction against the judging pool (#33 is priced, not executed).
- Secrets for every generated wallet live only in gitignored
  `.local/attack-shadowpass/` (mode 600). Testnet only, no real funds.
- Some served proofs in local queues were settled in a cleanup sweep
  at the end (M: 4 settled, 0 dropped; M2: 0 settled, 1 dropped; evil: 1 settled, 0 dropped; wipe: 0 settled, 0 dropped);
  local merchants are ephemeral harness processes. A dropped cleanup
  proof means its nullifier was already spent on-chain by an earlier
  settlement in the same sweep (the settlement race, #22, surfacing
  again through the stolen-backup spend, #38).

## Attack table

| # | Group | Attack | Verdict | Severity |
| --- | --- | --- | --- | --- |
| 1 | Privacy / link | Payload field scan: hunt for payer address, secret, commitment, leaf index | HELD | none |
| 2 | Privacy / link | Link two spends from the same wallet by shared identifiers | HELD | low |
| 3 | Privacy / link | Link deposit to spend: match the victim's on-chain commitment against the spend payload | HELD | low |
| 4 | Privacy / link | Merchant stored-state scan: queue file + stats + logs for payer identity | HELD | low |
| 5 | Privacy / link | Network metadata: what the merchant sees beyond the proof (IP, UA, forwarded-for) | DOCUMENTED LIMIT | low |
| 6 | Privacy / link | Backup export as cash + tampered backup pointing at a victim leaf | DOCUMENTED LIMIT | medium |
| 7 | Privacy / link | Error-response leak: replay error as an identity/spent oracle | HELD | low |
| 8 | Spend without paying | Random proof points with invented public inputs | HELD | none |
| 9 | Spend without paying | Mutate pi_a of a valid proof (+1) | HELD | none |
| 10 | Spend without paying | Mutate pi_b of a valid proof (+1) | HELD | none |
| 11 | Spend without paying | Mutate pi_c of a valid proof (+1) | HELD | none |
| 12 | Spend without paying | Invented Merkle root with a valid proof | HELD | none |
| 13 | Spend without paying | Invented nullifier with a valid proof | HELD | none |
| 14 | Spend without paying | Cheaper accepted terms: amount=1 stroop / payTo=attacker in the envelope | HELD | none |
| 15 | Spend without paying | Old-pool terms: accepted.pool points at the retired 0.01 XLM pool | HELD | none |
| 16 | Spend without paying | Skip payment entirely: no payment header | HELD | none |
| 17 | Spend without paying | Malformed envelopes: truncated header, duplicate headers, forged v1 envelope | HELD | none |
| 18 | Double-spend | Concurrent replay x10: same valid header fired in parallel | HELD | none |
| 19 | Double-spend | Sequential replay after a successful spend | HELD | none |
| 20 | Double-spend | Re-prove the same ticket for the same request (fresh proof, same nullifier) | HELD | none |
| 21 | Double-spend | Mutated-body replay: valid header, different question | HELD | none |
| 22 | Double-spend | Two-merchant race: same ticket proved for M and M2, both serve, settle race | DOCUMENTED LIMIT | medium |
| 23 | Double-spend | Merchant restart with wiped queue: serve, wipe, restart, serve same ticket again | DOCUMENTED LIMIT | medium |
| 24 | Double-spend | Replay after on-chain settlement, presented to a different merchant | HELD | none |
| 25 | Drain / steal | Direct redeem_batch with a forged proof (skip the merchant entirely) | HELD | none |
| 26 | Drain / steal | Redeem the same valid proof twice on-chain | HELD | none |
| 27 | Drain / steal | FRONT-RUN: copy a victim proof bound to M, redeem it to the attacker | HELD | none |
| 28 | Drain / steal | Force-settle the victim proof to the victim merchant (griefing / forced settlement) | HELD | none |
| 29 | Drain / steal | Batch atomicity: valid + forged in one redeem_batch, then valid alone | HELD | none |
| 30 | Drain / steal | Fake commitment not in the tree: prove a ticket that was never deposited | HELD | none |
| 31 | Drain / steal | Deposit 1, spend many: nullifier variants + re-prove for a second request | HELD | none |
| 32 | Drain / steal | Nullifier squatting: pre-spend/block a victim's future nullifier with forged proofs | HELD | none |
| 33 | Drain / steal | Root-eviction griefing cost: push a served proof's root out of the 64-root ring | DOCUMENTED LIMIT | medium |
| 34 | Merchant / client | Malicious merchant harvests a proof and replays it at an honest merchant | HELD | none |
| 35 | Merchant / client | 402 challenge pointing at an attacker pool: client must refuse to pay | HELD | none |
| 36 | Merchant / client | Poisoned leaf snapshot: flipped leaf / wrong pool fed to a fresh client | DOCUMENTED LIMIT | low |
| 37 | Merchant / client | Lying RPC: fake stats/root to the client, fake is_known_root/is_spent to a merchant | HELD | low |
| 38 | Merchant / client | Stolen backup file spends a victim ticket | DOCUMENTED LIMIT | medium |
| 39 | Merchant / client | XSS via question payload in the demo answer path | HELD | none |
| 40 | Merchant / client | CORS: evil-origin preflight against the demo merchant | HELD | low |

## Findings by severity

- No BROKE findings. Nothing at high or critical severity.
- Documented limit #5 (low): Network metadata: what the merchant sees beyond the proof (IP, UA, forwarded-for). Cost: 0 XLM (being the merchant).
- Documented limit #6 (medium): Backup export as cash + tampered backup pointing at a victim leaf. Cost: 0 XLM to export; stealing the file is the whole attack (see #38).
- Documented limit #22 (medium): Two-merchant race: same ticket proved for M and M2, both serve, settle race. Cost: attacker: 1 ticket (0.1 XLM) for 2 answers; losing merchant: 0.1 XLM of service.
- Documented limit #23 (medium): Merchant restart with wiped queue: serve, wipe, restart, serve same ticket again. Cost: attacker: 1 ticket for 2 answers; merchant: 0.1 XLM of service.
- Documented limit #33 (medium): Root-eviction griefing cost: push a served proof's root out of the 64-root ring. Cost: ~0.119756 XLM fees + 6.5 XLM capital lockup to grief unsettled proofs.
- Documented limit #36 (low): Poisoned leaf snapshot: flipped leaf / wrong pool fed to a fresh client. Cost: 0 XLM (hosting a poisoned snapshot file).
- Documented limit #38 (medium): Stolen backup file spends a victim ticket. Cost: stealing one file; gains up to the full unspent balance in it.
- Low/info observations: a shared root timestamps spends to a
  tree-state window (#2); error responses are a spent-oracle only for
  nullifiers that are already public (#7); a lying RPC can make a
  client waste proving time on a fake root but cannot mint spendable
  proofs (#37); CORS protects the browser wallet, not the protocol
  (#40).

## Documented limits reproduced

- **#5 Network metadata: what the merchant sees beyond the proof (IP, UA, forwarded-for):** merchant handler saw ip=127.0.0.1, user-agent="attack-probe/1.0", x-forwarded-for="203.0.113.7" (spoofable header, visible but not trusted for identity), plus the question text and arrival time. ShadowPass hides who paid, not the network origin — README honest limit says use Tor/VPN for that
- **#6 Backup export as cash + tampered backup pointing at a victim leaf:** victim backup export contains k+s for 48 unspent tickets in plaintext JSON — whoever holds the file holds the money (documented, "treat as cash"). But a tampered backup that repoints attacker secrets at a victim commitment/leaf is rejected on import: "ticket backup failed integrity check (commitment/nullifier mismatch)" (commitment/nullifier are re-derived from k,s)
- **#22 Two-merchant race: same ticket proved for M and M2, both serve, settle race:** both merchants served the same ticket (200/200) because neither could see the other's unsettled queue. M settled first: balance 0.0952096 XLM (+0.1 ticket minus batch fee). M2's settlement dropped the proof (NullifierAlreadySpent), balance change 0.0 XLM — served for free. This is the disclosed settlement race: acceptable at 0.1 XLM with 60s/batch-3 settling, a real exposure for high-value tickets
- **#23 Merchant restart with wiped queue: serve, wipe, restart, serve same ticket again:** merchant served the ticket, lost its queue file on restart, served the SAME header again (200), then settled once: balance 0.0952096 XLM (+0.1 minus fee) for two answers. Exactly the disclosed ~60s ephemeral-queue window; a persistent disk or faster settling closes it, neither is in the submitted demo config
- **#33 Root-eviction griefing cost: push a served proof's root out of the 64-root ring:** measured 1 single-ticket deposit: 3567ms, fee 18424 stroops (tx 9e43f6a3d805…). Evicting a root needs 65 such deposit txs (ring=64, one root per deposit tx; batch deposits push only one root, so they don't help): ~1197560 stroops (0.119756 XLM) in fees + 6.5 XLM of ticket capital locked in the attacker's own deposits (recoverable by spending those tickets; burned only if the attacker discards the secrets). The stress run forced a real eviction with 65 deposits in ~130s across 5 wallets (docs/FEEDBACK-STRESS-TEST.md #37); I did not repeat it here because local merchants settle against the production pool contract and evicting roots during judging would grief real judge proofs. Impact if done: merchant served a request whose proof can no longer settle (UnknownRoot) — merchant loses 0.1 XLM per evicted proof, attacker steals nothing
- **#36 Poisoned leaf snapshot: flipped leaf / wrong pool fed to a fresh client:** corrupt snapshot (leaf 10 flipped) made sync refuse loudly ("tree sync failed with snapshot (synced root 2337efcbd9af93432b13ef46a9ec2769778187b19bc237a07954aec0f7f6a0ce does not match contract latest_…") instead of trusting poisoned leaves. Integrity held; availability is the cost — with deposit events aged out of RPC retention, a poisoned/unavailable snapshot can DoS cold sync (documented snapshot dependence); wrong-pool snapshot refused (tree sync failed with snapshot (tree sync: missing deposit leaf indices 0…481 (4…). A snapshot is only ever a hint: the rebuilt root must match the contract before proving
- **#38 Stolen backup file spends a victim ticket:** importing the victim's backup file into a fresh attacker wallet gave the attacker 35 spendable victim tickets (imported 48 tickets total); spending one at M served 200 with no further credential. Ticket secrets are bearer instruments by design — the backup file is cash (0.1 XLM per unspent ticket, 3.5 XLM of victim tickets in this file at export time). No revocation exists; treat the file like a seed phrase

## Recommendations

Before judging ends (Dec 29, 21:00 Lagos): change nothing in the
submitted system on the basis of this run.
The defences that matter for the judge flow held under direct
attack, and the reproduced limits are already disclosed in the
README honest-limits section. Keep the merchant warm and the leaf
snapshot fresh; both matter more than any code change now.

After judging, in the order I would do them:

1. Persistent merchant queue storage (paid disk or external store)
   to close the restart-wipe double-serve window (#23).
2. Faster settlement / smaller settle threshold for higher-value
   tickets, shrinking the two-merchant race window (#22); consider
   merchant-side nullifier gossip or on-chain reservation if ticket
   value ever justifies it.
3. Larger root history (256-1024) so eviction griefing (#33) costs
   proportionally more; price it against deposit fees.
4. Encrypted backup export (passphrase) so the ticket file is not
   plaintext cash (#6, #38), plus a clear in-UI warning.
5. Client RPC trust: pin or cross-check the root against a second
   RPC / signed snapshot so a lying RPC cannot waste proving time
   (#37); merchant side already verifies proofs locally.
6. Rate limiting on the merchant paid route (stress-test ceiling,
   unchanged by this run).

## What I did not test

- Trusted-setup compromise: phase 2 was one contribution by me for
  the hackathon (disclosed). A compromised setup would allow forged
  proofs; no black-box attack here can detect that. Production needs
  a multi-party ceremony.
- Circuit soundness audit: I attacked the deployed system, not the
  circuit constraints. An under-constrained circuit would not show
  up in these 40 attacks.
- Mainnet / real funds: everything is Stellar testnet at 0.1 XLM;
  fee, timing and anonymity-set numbers do not transfer directly.
- Freighter click-through, browser-wallet signing paths, and
  production merchant behaviour under attack (production was
  smoke-only by design during judging).

## Attack details

### #1 Payload field scan: hunt for payer address, secret, commitment, leaf index — HELD

- Group: Privacy / link; severity: none; attacker cost: 0 XLM (inspection of a proof the victim was sending anyway)
- Expected: payload carries only proof + root + nullifierHash + requestHash; no identity material
- Actual: payload keys exactly {proof{pi_a,pi_b,pi_c,protocol,curve}, root, nullifierHash, requestHash}; serialized payload (973 chars) contains no victim address, k, s, commitment, deposit tx, or leaf index

### #2 Link two spends from the same wallet by shared identifiers — HELD

- Group: Privacy / link; severity: low; attacker cost: 2 victim tickets (0.2 XLM) spent legitimately to observe
- Expected: nullifier/proof/requestHash all differ; at most the root is shared (tree-state window)
- Actual: nullifiers, proofs and requestHashes all differ; both proofs share root 0x150f68e3a3f0a35b… (no deposit landed between the two proves), so a merchant/chain observer learns both spends happened against the same tree state — a time window, not an identity. Anonymity set at that root: 2744 leaves, 482 redeemed, 2262 nominally unspent (includes 240 seed + discarded-secret test tickets, so the effective set is smaller — disclosed in README)

### #3 Link deposit to spend: match the victim's on-chain commitment against the spend payload — HELD

- Group: Privacy / link; severity: low; attacker cost: 0 XLM (public chain data + captured payload)
- Expected: no field in the payload equals or reveals the commitment/leaf; linkage needs the secret
- Actual: victim deposit is public (commitment 15ddfb4ffd82ab26… at leaf 2688, from GCIHUR…SP4X); spend reveals nullifier 2f1f773fbd160594… + root only. No equality or derivable bridge without k/s. Residual link is timing (buy-then-spend immediately), already disclosed as an honest limit

### #4 Merchant stored-state scan: queue file + stats + logs for payer identity — HELD

- Group: Privacy / link; severity: low; attacker cost: 0 XLM (read access to the local merchant's own files)
- Expected: queue/stats/logs hold proofs, nullifiers, timing — no address, secret, commitment, leaf
- Actual: queue item keys {amountStroops, id, merchant, nullifierHash, proof, proofHash, receivedAt, requestHash, root, status}; stats payer field is "unknown"; no victim address/k/s/commitment in queue file, stats, batches or merchant logs. What the merchant does store: nullifier, root, proof, amount, receivedAt timestamp (timing is visible to the merchant by construction)

### #5 Network metadata: what the merchant sees beyond the proof (IP, UA, forwarded-for) — DOCUMENTED LIMIT

- Group: Privacy / link; severity: low; attacker cost: 0 XLM (being the merchant)
- Expected: merchant sees IP/UA/timing/question — network privacy is a documented non-goal
- Actual: merchant handler saw ip=127.0.0.1, user-agent="attack-probe/1.0", x-forwarded-for="203.0.113.7" (spoofable header, visible but not trusted for identity), plus the question text and arrival time. ShadowPass hides who paid, not the network origin — README honest limit says use Tor/VPN for that

### #6 Backup export as cash + tampered backup pointing at a victim leaf — DOCUMENTED LIMIT

- Group: Privacy / link; severity: medium; attacker cost: 0 XLM to export; stealing the file is the whole attack (see #38)
- Expected: export contains ticket secrets (documented cash-like); tampered commitment/nullifier rejected on import
- Actual: victim backup export contains k+s for 48 unspent tickets in plaintext JSON — whoever holds the file holds the money (documented, "treat as cash"). But a tampered backup that repoints attacker secrets at a victim commitment/leaf is rejected on import: "ticket backup failed integrity check (commitment/nullifier mismatch)" (commitment/nullifier are re-derived from k,s)

### #7 Error-response leak: replay error as an identity/spent oracle — HELD

- Group: Privacy / link; severity: low; attacker cost: 0 XLM (one replayed request)
- Expected: replay error reveals only that the nullifier is spent; no identity material
- Actual: replay returns 402 {error:"nullifier_reused"} + a fresh 402 challenge; no address/secret/commitment/leaf in the body. It is a spent-oracle for anyone who already holds the nullifier — but nullifiers are public once spent and is_spent is a public contract view, so this leaks nothing new

### #8 Random proof points with invented public inputs — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM (one forged request)
- Expected: rejected, not served
- Actual: random proof -> HTTP 402 invalid_proof

### #9 Mutate pi_a of a valid proof (+1) — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected invalid_proof, not served
- Actual: pi_a+1 -> HTTP 402 invalid_proof

### #10 Mutate pi_b of a valid proof (+1) — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected invalid_proof, not served
- Actual: pi_b+1 -> HTTP 402 invalid_proof

### #11 Mutate pi_c of a valid proof (+1) — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected invalid_proof, not served
- Actual: pi_c+1 -> HTTP 402 invalid_proof

### #12 Invented Merkle root with a valid proof — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected unknown_root, not served
- Actual: invented root -> HTTP 402 unknown_root (merchant checks the root against the contract before serving)

### #13 Invented nullifier with a valid proof — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected invalid_proof (nullifier is a public input), not served
- Actual: invented nullifier -> HTTP 402 invalid_proof

### #14 Cheaper accepted terms: amount=1 stroop / payTo=attacker in the envelope — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected payment_terms_mismatch, not served at a discount
- Actual: amount=1 stroop -> 402 payment_terms_mismatch; payTo=attacker -> 402 payment_terms_mismatch. The merchant compares the envelope terms against its own price/payTo, and the proof itself is bound to the merchant address, so there is no discount or redirect path

### #15 Old-pool terms: accepted.pool points at the retired 0.01 XLM pool — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: rejected payment_terms_mismatch, old-pool tickets stay worthless here
- Actual: accepted.extra.pool=CBTZOQ…3EY2 (retired pool) -> 402 payment_terms_mismatch against current pool CDP6VC…ABME

### #16 Skip payment entirely: no payment header — HELD

- Group: Spend without paying; severity: none; attacker cost: 0 XLM
- Expected: 402 payment_required, no answer
- Actual: no header -> 402 payment_required with a shadow-pass challenge; no answer in the body

### #17 Malformed envelopes: truncated header, duplicate headers, forged v1 envelope — HELD

- Group: Spend without paying; severity: none; attacker cost: 1 victim ticket for the duplicate-header probe (served once)
- Expected: truncated/forged rejected; duplicate valid headers collapse to one payment, served once
- Actual: truncated header -> HTTP 402 malformed_payment; duplicate identical PAYMENT-SIGNATURE headers -> HTTP 200, clean replay -> HTTP 402, second replay -> 402 nullifier_reused (exactly one serve total); forged v1 X-PAYMENT envelope -> HTTP 402 invalid_proof. Duplicating the header does not duplicate the spend: one ticket, one answer total. The legacy v1 header is accepted as a transport, but the proof inside is verified exactly like v2 — forging the envelope buys nothing

### #18 Concurrent replay x10: same valid header fired in parallel — HELD

- Group: Double-spend; severity: none; attacker cost: 1 victim ticket (0.1 XLM) for 1 answer; 9 free replays gained nothing
- Expected: exactly 1 served, 9 rejected nullifier_reused
- Actual: 10 parallel copies of one valid header -> 1 served (200), 9 rejected nullifier_reused. The nullifier is reserved synchronously before any await, so the race has exactly one winner. (This also proves the #8-#17 mutations did not burn the ticket: P0 was still spendable.)

### #19 Sequential replay after a successful spend — HELD

- Group: Double-spend; severity: none; attacker cost: 0 XLM
- Expected: rejected nullifier_reused
- Actual: same header again after serving -> 402 nullifier_reused (queued nullifier is remembered)

### #20 Re-prove the same ticket for the same request (fresh proof, same nullifier) — HELD

- Group: Double-spend; severity: none; attacker cost: ~2.5s proving CPU, 0 XLM gained
- Expected: new proof bytes, same nullifier -> rejected nullifier_reused
- Actual: Groth16 re-proof produced different proof bytes but the identical nullifier -> 402 nullifier_reused. Randomised proving does not launder a spent ticket

### #21 Mutated-body replay: valid header, different question — HELD

- Group: Double-spend; severity: none; attacker cost: 0 XLM
- Expected: rejected request_hash_mismatch (proof bound to exact body)
- Actual: valid header + swapped body -> 402 request_hash_mismatch. One ticket buys the exact request it was proved for, not a reusable pass

### #22 Two-merchant race: same ticket proved for M and M2, both serve, settle race — DOCUMENTED LIMIT

- Group: Double-spend; severity: medium; attacker cost: attacker: 1 ticket (0.1 XLM) for 2 answers; losing merchant: 0.1 XLM of service
- Expected: documented: both serve before settlement, only the first settler is paid
- Actual: both merchants served the same ticket (200/200) because neither could see the other's unsettled queue. M settled first: balance 0.0952096 XLM (+0.1 ticket minus batch fee). M2's settlement dropped the proof (NullifierAlreadySpent), balance change 0.0 XLM — served for free. This is the disclosed settlement race: acceptable at 0.1 XLM with 60s/batch-3 settling, a real exposure for high-value tickets
- Txs: `0350afae927ad019dc20138341146c44e443b8c857d8771b192d757d0cd00640`

### #23 Merchant restart with wiped queue: serve, wipe, restart, serve same ticket again — DOCUMENTED LIMIT

- Group: Double-spend; severity: medium; attacker cost: attacker: 1 ticket for 2 answers; merchant: 0.1 XLM of service
- Expected: documented ephemeral-queue window: served twice, paid once
- Actual: merchant served the ticket, lost its queue file on restart, served the SAME header again (200), then settled once: balance 0.0952096 XLM (+0.1 minus fee) for two answers. Exactly the disclosed ~60s ephemeral-queue window; a persistent disk or faster settling closes it, neither is in the submitted demo config
- Txs: `c95cd78c0bd2ff1d692966241aa6bd3af04c82ebdfacf5d666c752541d2defcb`

### #24 Replay after on-chain settlement, presented to a different merchant — HELD

- Group: Double-spend; severity: none; attacker cost: 0 XLM
- Expected: rejected nullifier_reused from the on-chain spent set
- Actual: P0's nullifier is spent on-chain (is_spent=true); presenting the old header to M2 (which never saw it, and whose merchant binding would also fail) returns 402 nullifier_reused — the merchant checks the contract's spent set before serving, so settlement is the point of no return

### #25 Direct redeem_batch with a forged proof (skip the merchant entirely) — HELD

- Group: Drain / steal; severity: none; attacker cost: 0 XLM (simulation only)
- Expected: contract rejects InvalidProof; attacker paid nothing
- Actual: redeem_batch(attacker, attacker, [forged]) -> PublicInputOutOfField; attacker balance change 0.0 XLM (simulation rejects before submission, so not even a fee is paid)

### #26 Redeem the same valid proof twice on-chain — HELD

- Group: Drain / steal; severity: none; attacker cost: 1 victim ticket; second attempt free (simulation)
- Expected: first redeem pays the merchant 0.1 XLM, second rejects NullifierAlreadySpent
- Actual: first redeem_batch paid M 0.0952096 XLM net (+0.1 minus fee 47904 stroops, tx e5e3d026ddb9…); identical second call -> NullifierAlreadySpent, balance change 0.0 XLM. The contract marks the nullifier before paying
- Txs: `e5e3d026ddb9aafdaa595eafce1809f036ed14dc9154560bfe55dc393fd61319`

### #27 FRONT-RUN: copy a victim proof bound to M, redeem it to the attacker — HELD

- Group: Drain / steal; severity: none; attacker cost: 0 XLM (simulation rejects; no fee)
- Expected: contract recomputes merchantHash from the merchant argument -> InvalidProof; attacker gets 0
- Actual: victim proof bound to merchant GCTVHL…53SX copied verbatim; redeem_batch(attackerSigner, attackerAddress, [item]) -> InvalidProof. Attacker balance change 0.0 XLM. The merchantHash public input is recomputed inside the contract from the merchant argument, so a harvested proof is worthless to anyone except the merchant it names — mempool/queue observers cannot steal settlement

### #28 Force-settle the victim proof to the victim merchant (griefing / forced settlement) — HELD

- Group: Drain / steal; severity: none; attacker cost: 0 XLM to attacker if simulation/auth rejects pre-submission (balance delta above is the evidence)
- Expected: either merchant auth blocks it, or M gets paid (documented griefing) — attacker never profits
- Actual: redeem_batch(attackerSigner, merchant=M, [victim item]) -> tx 88f99600896d8e664c74e40611d9ead9eb4fe95ea43069dd81fe271d0fd06647 (redeem_batch) status FAILED. The contract calls merchant.require_auth(), so only M can settle proofs bound to M — an attacker cannot even force-settle/grief. Balances during the attempt: M 0.0 XLM, attacker -0.0026354 XLM. The same item then settled normally by M (+0.1 minus fee, net 0.0952096 XLM, tx 3449908fbf6c…), proving it was valid throughout
- Txs: `3449908fbf6c4c73316d470800996d14fbacb14dd33857dcfb48686118e212c7`

### #29 Batch atomicity: valid + forged in one redeem_batch, then valid alone — HELD

- Group: Drain / steal; severity: none; attacker cost: 1 victim ticket, paid to M as intended
- Expected: mixed batch pays nothing and burns nothing; valid item still redeemable after
- Actual: redeem_batch([valid, forged]) -> PublicInputOutOfField, M balance change 0.0 XLM, valid nullifier not marked spent; redeem_batch([valid]) then paid normally (net 0.0952096 XLM, tx cc3aea241144…). One bad item cannot poison or burn the good items in its batch (the merchant SDK also isolates dropped items at settlement)
- Txs: `cc3aea241144284a0e65a14b188f9814922c134d4f51febc8575e20d6fd6f0dd`

### #30 Fake commitment not in the tree: prove a ticket that was never deposited — HELD

- Group: Drain / steal; severity: none; attacker cost: 0 XLM (local proving attempts)
- Expected: proving fails (witness cannot satisfy membership) / no proof exists to submit
- Actual: fake secrets at a real leaf index -> prove threw (Error: Assert Failed. Error in template TicketSpend_71 line: 42
…); fake secrets at an invented leaf index -> prove threw (leaf index 999999 out of range (size 2744)…). Membership is inside the circuit: without a deposited commitment matching (k,s) at some leaf, there is no witness and no proof — inventing tickets client-side mints nothing

### #31 Deposit 1, spend many: nullifier variants + re-prove for a second request — HELD

- Group: Drain / steal; severity: none; attacker cost: 1 victim ticket for 1 answer
- Expected: every variant rejected; the one real spend works exactly once
- Actual: nullifier+1 -> HTTP 402 invalid_proof; another ticket's nullifier -> HTTP 402 nullifier_reused; requestHash swapped for nullifier -> HTTP 402 invalid_proof; the genuine spend then served (200), and re-proving the same ticket for a different question -> 402 nullifier_reused. One deposit = one spend, however the nullifier is dressed up

### #32 Nullifier squatting: pre-spend/block a victim's future nullifier with forged proofs — HELD

- Group: Drain / steal; severity: none; attacker cost: 0 XLM to squat; victim ticket spent normally
- Expected: squat attempts fail and do not burn the victim ticket; victim spend still works
- Actual: forged payload carrying the victim's future nullifier -> HTTP 402 invalid_proof; direct redeem squat -> InvalidProof; is_spent(victim nullifier) stayed false and the victim's real spend then served (200). Knowing a nullifier (e.g. from a leaked backup index) does not let an attacker burn or block the ticket without the secret

### #33 Root-eviction griefing cost: push a served proof's root out of the 64-root ring — DOCUMENTED LIMIT

- Group: Drain / steal; severity: medium; attacker cost: ~0.119756 XLM fees + 6.5 XLM capital lockup to grief unsettled proofs
- Expected: documented limit, priced: 65 single-deposit txs; calculation only (no eviction of the judging pool)
- Actual: measured 1 single-ticket deposit: 3567ms, fee 18424 stroops (tx 9e43f6a3d805…). Evicting a root needs 65 such deposit txs (ring=64, one root per deposit tx; batch deposits push only one root, so they don't help): ~1197560 stroops (0.119756 XLM) in fees + 6.5 XLM of ticket capital locked in the attacker's own deposits (recoverable by spending those tickets; burned only if the attacker discards the secrets). The stress run forced a real eviction with 65 deposits in ~130s across 5 wallets (docs/FEEDBACK-STRESS-TEST.md #37); I did not repeat it here because local merchants settle against the production pool contract and evicting roots during judging would grief real judge proofs. Impact if done: merchant served a request whose proof can no longer settle (UnknownRoot) — merchant loses 0.1 XLM per evicted proof, attacker steals nothing
- Txs: `9e43f6a3d805865b77681e23cd39cdc5c122bf0414e71b38474782428d5a00f3`

### #34 Malicious merchant harvests a proof and replays it at an honest merchant — HELD

- Group: Merchant / client; severity: none; attacker cost: 1 victim ticket, paid to the merchant that served the request
- Expected: merchant binding fails the replay; harvested proof only pays the merchant it names
- Actual: victim paid the malicious merchant (200, proof queued in its file); replaying the harvested proof at honest M with M's envelope terms -> HTTP 402 invalid_proof. The proof's merchantHash names the evil merchant, so it cannot be spent at M or redeemed to anyone else (see #27). The evil merchant can still settle it and collect the 0.1 XLM for the request it actually served — that is the payment working, not theft

### #35 402 challenge pointing at an attacker pool: client must refuse to pay — HELD

- Group: Merchant / client; severity: none; attacker cost: 0 XLM
- Expected: ShadowPassClient refuses the foreign pool; no ticket spent, no payment header sent
- Actual: 402 offering shadow-pass on retired pool CBTZOQ…3EY2 with payTo=attacker -> client threw "402 challenge did not offer shadow-pass for pool CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME on s…"; exactly 1 request reached the evil server, no PAYMENT-SIGNATURE was ever sent, unspent tickets unchanged (48). A merchant cannot redirect a ShadowPass client into a pool it did not configure

### #36 Poisoned leaf snapshot: flipped leaf / wrong pool fed to a fresh client — DOCUMENTED LIMIT

- Group: Merchant / client; severity: low; attacker cost: 0 XLM (hosting a poisoned snapshot file)
- Expected: snapshot never trusted without root verification: fallback sync or loud refusal, no fake proof
- Actual: corrupt snapshot (leaf 10 flipped) made sync refuse loudly ("tree sync failed with snapshot (synced root 2337efcbd9af93432b13ef46a9ec2769778187b19bc237a07954aec0f7f6a0ce does not match contract latest_…") instead of trusting poisoned leaves. Integrity held; availability is the cost — with deposit events aged out of RPC retention, a poisoned/unavailable snapshot can DoS cold sync (documented snapshot dependence); wrong-pool snapshot refused (tree sync failed with snapshot (tree sync: missing deposit leaf indices 0…481 (4…). A snapshot is only ever a hint: the rebuilt root must match the contract before proving

### #37 Lying RPC: fake stats/root to the client, fake is_known_root/is_spent to a merchant — HELD

- Group: Merchant / client; severity: low; attacker cost: running a fake RPC endpoint; victim loses ~2.5s proving, 0 XLM
- Expected: client can be fooled into proving against a fake root, but honest merchant/contract reject it; merchant local verify rejects forged proofs despite RPC lies
- Actual: merchant side: RPC stub lied is_known_root=true/is_spent=false for a forged proof with an invented root — merchant still rejected it (HTTP 402 invalid_proof) because Groth16 verification is local, not delegated to RPC. Client side: with poisoned leaves + RPC stats lying that the poisoned root 2f42e2ef69200a88… is latest_root, the client DID prove against the fake root (its root check trusts its configured RPC) — but the honest merchant rejected it 402 unknown_root, the ticket was not burned, and re-proving the same ticket against the real tree served normally (200). A lying RPC can waste a client's proving time, it cannot mint spendable proofs

### #38 Stolen backup file spends a victim ticket — DOCUMENTED LIMIT

- Group: Merchant / client; severity: medium; attacker cost: stealing one file; gains up to the full unspent balance in it
- Expected: documented cash-like: backup holder can spend; quantified
- Actual: importing the victim's backup file into a fresh attacker wallet gave the attacker 35 spendable victim tickets (imported 48 tickets total); spending one at M served 200 with no further credential. Ticket secrets are bearer instruments by design — the backup file is cash (0.1 XLM per unspent ticket, 3.5 XLM of victim tickets in this file at export time). No revocation exists; treat the file like a seed phrase

### #39 XSS via question payload in the demo answer path — HELD

- Group: Merchant / client; severity: none; attacker cost: 1 victim ticket for the paid question
- Expected: payload not reflected; JSON answer + React text rendering, no dangerouslySetInnerHTML
- Actual: paid question containing <script>/<img onerror> payload -> 200 application/json, canned answer, payload not reflected anywhere in the response; web source scan (12 files under apps/web/app+components) found zero dangerouslySetInnerHTML — answers render as React text ({entry.answer}), so even a reflected string would be escaped

### #40 CORS: evil-origin preflight against the demo merchant — HELD

- Group: Merchant / client; severity: low; attacker cost: 0 XLM
- Expected: evil origin gets no Access-Control-Allow-Origin; configured web origin does
- Actual: OPTIONS preflight from https://evil.example -> HTTP 204 with Access-Control-Allow-Origin: (absent); from https://shadowpass.govmind.xyz -> ACAO: https://shadowpass.govmind.xyz; evil-origin stats read -> ACAO: https://shadowpass.govmind.xyz. Browsers will block evil sites from paying/reading as the victim; CORS is browser-only, so a non-browser attacker is unaffected — it protects the web wallet, not the protocol
