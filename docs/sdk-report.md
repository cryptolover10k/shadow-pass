# ShadowPass — Phase 3 SDK report

**Date:** 2026-12-16 · Client/server SDKs, demo merchant, CLI agent, and a
real testnet end-to-end run against the Phase 2 pool
(`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`, 0.01 XLM/ticket).
All numbers below are measured; tx hashes link to stellar.expert.

## What was built

Monorepo (npm workspaces, TypeScript strict, `tsc -b` project references):

- **`@shadowpass/client`** (`packages/client`) — browser-compatible core,
  Node file store + keypair signer under `@shadowpass/client/node`.
  Ticket generation/storage abstraction (file mode 600 + in-memory),
  export/import backup with integrity checks, spent tracking, recent-spends
  log; Merkle sync from pool `deposit` events via RPC `getEvents`
  (paginated, leaf cache persisted in the ticket store, root verified
  against contract `latest_root`); `buyTickets(n)` chunked at 32/tx behind
  a `TransactionSigner` interface (Freighter-shaped, so the web app can
  plug in a wallet signer); snarkjs Groth16 prover with configurable
  wasm/zkey path-or-URL; `fetch` wrapper that pays `shadow-pass` 402s and
  marks tickets spent only on merchant acceptance, with typed errors.
  Encoding/merkle ported from the Phase 2 JS to TS; the old
  `src/crypto.js` / `src/merkle.js` entries re-export the built modules so
  the Phase 1/2 scripts keep working.
- **`@shadowpass/server`** (`packages/server`) — `shadowPass({ price,
  payTo, pool, asset, network, vk, settler, queueFile })` Express
  middleware. Unpaid → x402 v2 402; paid → recompute request/merchant
  hashes, on-chain root + nullifier checks (RPC simulation) plus a local
  pending/in-flight nullifier reservation, off-chain snarkjs verification,
  crash-safe persistent proof queue (persisted before the response is
  served), `PAYMENT-RESPONSE` receipt header. `settleNow()` + optional
  threshold/interval worker, batches of ≤3, bad-item isolation by
  simulation on atomic failure, recorded batches, and
  `GET /__shadowpass/stats` + `/batches` (CORS, no secrets).
- **Demo merchant** (`apps/merchant-demo`) — Private Health AI,
  `POST /ask` canned keyword-matched answers, disclaimer on every
  response, `GET /suggested-questions`, merchant keypair from
  `.local/merchant.env` only.
- **CLI agent** (`examples/agent.ts`) — friendbot-funded account in
  `.local/`, buys tickets if needed, pays 3 questions through the client
  fetch wrapper, prints receipts, optional `--replay` reused-ticket demo,
  triggers settlement, prints batch tx + merchant balance delta. Reruns
  reuse stored tickets.

Dependencies kept minimal: express 4, `@stellar/stellar-sdk` 17.5,
snarkjs, circomlibjs; dev: typescript 5.9, tsx. Tests use `node:test`
(via tsx) rather than vitest — one less framework, and the suite needs
`--test-force-exit` because snarkjs's worker pool keeps the event loop
alive after proving.

## x402 v2 conformance and deviations

Verified against current x402 documentation (Dec 2026): v2 carries the
challenge base64-encoded in `PAYMENT-REQUIRED`, the payment in
`PAYMENT-SIGNATURE`, the settlement result in `PAYMENT-RESPONSE`; the
requirements amount field is `amount` in atomic units (v1:
`maxAmountRequired`); the payment payload echoes the chosen requirement as
`accepted`; networks are CAIP-2 (`stellar:testnet`). The client parses the
header first and falls back to a v1 JSON body; the server accepts both
`PAYMENT-SIGNATURE` and legacy `X-PAYMENT`, and the client can send the
legacy header with `{ legacyHeader: true }`.

Deviations, all inherent to a custom scheme and documented in code:

1. `scheme: "shadow-pass"` payload is a Groth16 proof + public inputs
   (`root`, `nullifierHash`, `requestHash`) instead of a signed
   transaction/authorization. There is no payer address anywhere.
2. Settlement is deferred and batched, so `PAYMENT-RESPONSE` reports
   `{ ticketAccepted: true, settlement: "pending", proofHash, ... }`
   instead of a settlement tx hash; batch txs appear via
   `/__shadowpass/batches`.
3. `extra` carries `{ pool, denomination, depth, assetDecimals }` so the
   client can sync the right tree. `maxAmountRequired` is emitted
   alongside `amount` for v1 readers, and the 402 JSON body repeats the
   header object (v2 servers may send `{}`; the body copy aids legacy
   clients and debugging).

## Tree sync and RPC retention

Testnet Soroban RPC retention measured via `getHealth`:
`ledgerRetentionWindow = 120960` ledgers (~7 days). Each `getEvents` call
scans a bounded range (~10k ledgers) and returns an advancing cursor even
for empty pages, so sync pages until the cursor stops moving — a cold
sync of the 340-leaf pool took ~4.2s and the root matched the contract
exactly; a cached resync took ~0.4s. Leaves are cached in the ticket
store, so a client that syncs once only fetches new events afterwards. A
cold client arriving after early deposits aged out of retention must be
given `knownLeaves` and/or a `startLedger` inside the window plus the
earlier leaves; sync throws `TreeSyncError` rather than proving against a
partial tree. The agent's own fresh deposits always sync fine.

## Crash-safety ordering

`buyTickets` persists new tickets as `pending` **before** broadcasting the
deposit and flips them to `unspent` only after the deposit confirms
(leaf indices then corrected by tree sync; pending tickets found in the
synced tree are reconciled). Persisting only after confirmation would
lose paid-for tickets if the process died between confirmation and the
write. Symmetrically, the server persists an accepted proof to its queue
before serving the response.

## Tests

`npm test` (build + `node:test`): **21 passed, 0 failed** (~18s).

- Client (15): encoding + merkle shared vectors, ticket generation,
  memory/file stores (mode 600), backup export/import + tamper rejection,
  402 parsing (v2 header, v1 body/`maxAmountRequired`), fetch wrapper
  pay/retry/mark-spent, no-tickets, `nullifier_reused` burns locally,
  `unknown_root` typed error, non-402 passthrough.
- Server (4): pending-nullifier reservation, queue persistence across
  restarts, dropped-item semantics, and a full middleware integration with
  a **real Groth16 proof** (fixture ticket, chain faked at the
  `PoolChain` seam): 402 shape, paid 200 + `PAYMENT-RESPONSE`, replay →
  `nullifier_reused`, tampered body → `request_hash_mismatch`, settle →
  stats/batches reflect it.
- Merchant (2): suggested questions all answered specifically, keyword
  matching + disclaimer.

## Testnet end-to-end (real pool, local merchant)

Merchant `GB2BG4QTZKHDEW6IWMGCC5DY3W57XAQCKO4WACNVHIB55XNEFBLZ56GS`,
agent `GBPUDIONYXXNPNKPI3ASSSTXQWGR2V7TI24XOAUU5R6CAOO7VODTXUJB`
(keypairs/tickets only in gitignored `.local/`, mode 600).

Run 1 (`node examples/dist/agent.js --replay`):

```
tickets: 0 unspent
buying 10 tickets (deposit into pool)...
  deposit tx https://stellar.expert/explorer/testnet/tx/80e1e93e32e230d58099583e14b921d2f5e644a11aaed7fb42ef500a41be277a
  bought in 6914ms, fee 103112 stroops
tickets: 10 unspent

Q: Can I take ibuprofen with my blood pressure medication?
   Paid 0.01 XLM with a ticket · proof 0x9981a36c7069… · payer hidden · settlement pending · proved in 2900ms
Q: Is a home HIV test reliable?
   Paid 0.01 XLM with a ticket · proof 0x89543b313061… · payer hidden · settlement pending · proved in 2465ms
Q: What helps with anxiety at night?
   Paid 0.01 XLM with a ticket · proof 0x3943659434bf… · payer hidden · settlement pending · proved in 2637ms
tickets left: 7

replaying the first payment header (same ticket again)...
  merchant responded HTTP 402, error=nullifier_reused — reused ticket blocked

merchant stats before settlement: waiting=3 reusedBlocked=1 payer=unknown
triggering settlement (redeem_batch on testnet)...
  settled 3 proof(s), 300000 stroops, fee 240088 stroops
  batch tx https://stellar.expert/explorer/testnet/tx/fb0fda079e93cac45418e029bdfd3d79fb600b0aa074c72ee1b895f8754508e4
merchant balance: 100000000000 -> 100000059912 stroops (delta 59912 = tickets - settlement fee)
```

Run 2 (rerun, reuses stored tickets — no new deposit): 7 unspent → 3 more
paid questions (proved in 2957/2345/2519ms) → 4 left, second batch of 3
settled in tx
[`3087a018…`](https://stellar.expert/explorer/testnet/tx/3087a018a801a24377fa14e41b612e618da69b1d7328685dc0917882eb425b1a),
merchant balance → 100,000,119,824 stroops.

Final merchant stats: `requests=14, validProofs=6, reusedBlocked=1,
waiting=0, earnedSettled=0.06 XLM (600000 stroops), batches=2,
lastVerifyMs=10, payer="unknown"`. Pool stats after: deposits 350,
redeemed 10 (Phase 2's 340/4 plus this run's 10/6).

Measured timings: proving 2,345–2,957ms per ticket in Node (depth 20);
off-chain verification 10–15ms (`lastVerifyMs` in stats). Settlement fee
240,088 stroops per batch of 3 (~80k/proof, consistent with Phase 2).

## Reproduce

```bash
npm install
npm run build
npm test
npm run merchant            # terminal 1: Private Health AI on :4021
npm run agent -- --replay   # terminal 2: buy, ask 3, replay, settle
```

First run creates `.local/merchant.env`, `.local/agent.env`,
`.local/agent-tickets.json`, `.local/merchant-queue.json` (gitignored,
mode 600) and friendbot-funds both accounts. Nothing here deploys
publicly or touches mainnet.
