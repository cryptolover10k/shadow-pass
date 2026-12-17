# ShadowPass — Phase 4 web app report

**Date:** 2026-12-16 · Next.js web app (landing + 4 screens) built and
verified **locally only** against the live testnet pool
(`CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`, 0.01 XLM/ticket)
and the local demo merchant. Nothing was deployed publicly and nothing was
pushed. All numbers below are measured; tx hashes link to stellar.expert.
Screenshots are real captures from the 2026-12-16 verification run
(`docs/screenshots/`), compared against `design/` mockups 01/03/04/05/06.
Numbers in them are as of that run, not current state.

## What was built

`apps/web` (`@shadowpass/web`, Next.js 16.5 + React 19 + TypeScript, npm
workspace member), plain CSS design tokens from brief §9.2 (Umbra/Lime/
Violet, Sora/Inter/JetBrains Mono self-hosted via Fontsource), sidebar
shell per mockups, mobile stacking, touch targets ≥44px, labels/focus
states/aria-live on chat and status regions.

| Route | Screen | Real data sources |
|---|---|---|
| `/` | Landing: animated Eclipse logo hero, "Pay for any API. Leave no trail.", problem, deposit→prove→settle, SDK snippets (real API), live pool count, contract/tx links, honest limits (§11), GovMind, solo voice | Pool stats from contract; tx hashes from `deployments/testnet.json` |
| `/app` | Wallet "Your passes": tickets left, privacy pool (deposits−redeemed), spent today, ticket strip (lime unspent / violet spent / dashed pending), buy flow, recent private spends, backup export/import | Contract stats, local ticket store, Horizon balance |
| `/app/demo` | Live demo chat vs merchant API, suggested questions from merchant, "Making your proof…" with elapsed time, receipt line, disclaimer, What-the-API-saw panel, 4-step how-it-works, no-tickets state, replay-a-ticket bonus | Merchant `/__shadowpass/stats` polling, SDK receipt |
| `/app/merchant` | Earned settled / waiting / reused-blocked, settlement batches table, Settle now (real `redeem_batch`), code snippet with real addresses, double-spend-race note | Merchant stats/batches/settle endpoints, 5s polling |
| `/app/chain` | Normal pay-per-request trail vs ShadowPass trail, every row a real tx linked to stellar.expert, stay-hidden tips, real mixed-together count | `deployments/testnet.json` normalTrail + deposit, live merchant batches, pool stats, your own deposit txs |

Animated Eclipse logo (brief §9.3 CSS, 5s loop, reduced-motion respected)
on landing hero and wallet setup; static mark in sidebar/nav. Favicon,
PWA icons (192/512, apple 180, 64/32 dropping stub/perforation) and OG
image 1200×630 are rendered from the supplied SVG mark in headless
Chromium with real Sora (`apps/web/scripts/generate-icons.mjs`) — no
generated imagery.

### Wallet for a judge with nothing installed

- **Built-in testnet demo wallet**: keypair generated in the browser,
  friendbot-funded, buys tickets via real deposit txs. Clearly labelled
  "Testnet demo wallet" everywhere; export wallet + export/import ticket
  backup; losing=losing warning.
- **Freighter** via `@stellar/freighter-api` **6.0.1** (verified against
  the published package: `isConnected()`, `requestAccess()`,
  `getNetworkDetails()`, `signTransaction(xdr, {networkPassphrase,
  address}) → {signedTxXdr, signerAddress, error?}`). It implements the
  client SDK `TransactionSigner` interface; network mismatch is rejected
  with a plain message; absence degrades to "(not detected)" and the demo
  wallet path. **Not exercised end-to-end here** — no Freighter extension
  in the headless browser; the signer code path is the same interface the
  demo signer uses, but treat Freighter as implemented-not-verified until
  clicked through in a real browser.
- **Browser storage, exactly**: `localStorage["shadowpass.wallet.v1"]`
  = `{kind, address, secret?}` (secret only for the demo wallet, plaintext,
  testnet-only, labelled in UI — encrypting with a browser-held key would
  be theatre); `localStorage["shadowpass.tickets.v1"]` = SDK ticket store
  state (ticket secrets, statuses, spend log, cached Merkle leaves).
  Freighter stores no secret. Documented in `lib/browser-client.ts`.
- Buy flow: quantity, total in XLM, chunking notice when >32 (pool cap
  32/tx), progress states, deposit tx links. Denomination shown as the
  actual **0.01 XLM**, one fixed size (see deviations).

### Merchant CORS

Browsers preflight a POST carrying `PAYMENT-SIGNATURE`; the merchant now
answers `OPTIONS` and exposes `PAYMENT-REQUIRED`/`PAYMENT-RESPONSE`.
Origin is configurable: server SDK `corsOrigin` option, merchant
`WEB_ORIGIN` env (comma-separated, default `*` for the public testnet
demo).

### Normal-trail column (honesty label)

I did **not** add `@x402/stellar`/a facilitator for the contrast column.
Instead `scripts/normal-trail.mjs` made **3 real direct SAC transfer
payments** of 0.01 XLM from one demo wallet
(`GCEM2QLOBVEDIGCOO4FVKTKD4KD4FYKHQC3JVLFP7ABBWNYFCFCH7H5B`) to the demo
merchant, recorded in `deployments/testnet.json` (`normalTrail`):

- [0a6e367d…](https://stellar.expert/explorer/testnet/tx/0a6e367d9dd4ad56dec71182ed286fbd8db54a182dea9aba595262b9952d7bf6) (ledger 6284727)
- [db2e2153…](https://stellar.expert/explorer/testnet/tx/db2e2153d4a6a81a556c641e7203dbabbb1a4f7fd7f7f99307fb068f20677aed) (ledger 6284728)
- [d0e6e820…](https://stellar.expert/explorer/testnet/tx/d0e6e82044d8af7eaf6804a18e0b28f0be0ce38f8618a51db616b841bf788a84) (ledger 6284729)

The UI labels this honestly: *"the standard x402 exact scheme on Stellar
settles as a public transfer from your wallet to the API. These are three
real direct payments of the same 0.01 XLM from one demo wallet to this
merchant, made for contrast — not x402 facilitator transactions."*
Column title is "Normal pay-per-request", not "Normal x402".

## Verification (headless Chromium, real testnet, no mocks)

`apps/web/scripts/e2e.mjs` drives the production build
(`npm run web:build && npm run web:start`) + local merchant. First run
(fresh browser state), 2026-12-16 19:06 UTC:

```
wallet GCSBL6BW3ZBKG4V2OEMQP2JW7A4EYYHSG4ZFMWGQEBG7T7QX4MG5DGQ7 (created+friendbot in 4,899ms)
buy 10 tickets in 5,373ms
  deposit tx https://stellar.expert/explorer/testnet/tx/bb1e6bc269cf0626060c0d191e9af36b3760f63fc3b795cbeeae0dccbacceaf9
Paid 0.01 XLM with a ticket · proof 0xf4241333…259f · payer hidden · settlement pending · proved in 3.0s in your browser
  (ask total 5,533ms incl. tree sync + 402 round-trip; merchant waiting 0→1)
replay same payment header -> rejected HTTP 402 nullifier_reused
settle now in 3,897ms
  batch tx https://stellar.expert/explorer/testnet/tx/0e8e453337c02af9e4cee8a391bb796866d4a7bf2418757a333fa51eebca2b12
```

Repeat runs (same browser profile) proved in **3.0s** and **2.2s** in
Chromium; merchant proof-check `lastVerifyMs` was **541ms on the first
verify after merchant start** (snarkjs warmup, shown honestly in the
panel) and **25ms / 13ms warm**. Settlement batches from the web runs:
[0e8e4533…](https://stellar.expert/explorer/testnet/tx/0e8e453337c02af9e4cee8a391bb796866d4a7bf2418757a333fa51eebca2b12),
[a8036197…](https://stellar.expert/explorer/testnet/tx/a80361975fef9015778685ede16aa3aed3699cd13f4318220e4a154567f624ff),
[aa9f2885…](https://stellar.expert/explorer/testnet/tx/aa9f2885ee8336dfc25db02665c21ebccdcd1c92edb4987a37f93953e8b51399)
(1 proof each, fee ~88,739 stroops). Final merchant stats after web runs:
`requests=27, validProofs=9, reusedBlocked=6, waiting=0,
earnedSettled=0.09 XLM, batches=5, payer="unknown"`. Pool after web buy:
360 deposited / 11+ redeemed (live count in UI).

One real bug found by the repeat runs: a ticket restored from stale
browser state was already spent on-chain; the merchant correctly rejected
it (`nullifier_reused`) and the SDK marked it spent locally. The web ask
flow now retries with the next ticket (up to 3) in that case — verified
in the final run (burned ticket skipped, proof 2.2s, verify 13ms).

Screenshots (desktop 1440px + mobile 390px, all 5 routes):
`docs/screenshots/01-landing-{desktop,mobile}.png` …
`05-chain-{desktop,mobile}.png`, evidence JSON alongside. Design match:
sidebar, stat cards, ticket strip, chat bubbles, violet API panel,
lime-highlighted waiting/ShadowPass cards and chain columns all follow
mockups 03–06; numbers differ because they are real (10 tickets, pool
~349, 0.01 XLM not 1¢). Fixes after screenshot review: small logo mark,
mobile sidebar stacking, address overflow, table min-width.

Tests/builds:

```
npm test                       # root: 21 passed, 0 failed (SDK/merchant)
npm run test -w @shadowpass/web  # 4 passed (format helpers)
npm run web:build              # Next 16.5 webpack build passes; 5 routes static
```

### Browser bundling notes

- SDK (snarkjs/circomlibjs/stellar-sdk) loads via dynamic `import()` only;
  landing ships none of it. Largest JS chunk 1.6MB (snarkjs, lazy);
  `.next/static` total 5.8MB.
- Proving params: `ticket_spend.wasm` 1.8MB + `ticket_spend.zkey` 5.2MB
  copied from `circuits/artifacts/` to `public/circuits/` by
  `scripts/copy-circuits.mjs` (predev/prebuild, gitignored copies) and
  fetched by snarkjs on first proof — never bundled.
- Webpack (not Turbopack): `next build --webpack` with fallbacks for
  Node builtins snarkjs references (`fs/path/net/tls/...`) and
  `Buffer`/`process` providers (`buffer` + `process` packages). One
  expected warning: snarkjs `web-worker` critical-dependency expression.
- VM quirk: this machine's egress proxy requires auth Chromium cannot
  present (`ERR_TUNNEL_CONNECTION_FAILED`); `e2e.mjs` starts a local
  CONNECT relay when `HTTPS_PROXY` is set (credentials from env, never
  printed) and ignores cert errors for that local run only. Normal
  machines need none of this.

## Run locally

```bash
npm install
npm run build            # SDKs + merchant
npm run merchant         # terminal 1: Private Health AI http://127.0.0.1:4021
npm run web:dev          # terminal 2: web http://localhost:3000  (or web:build + web:start)
npm run e2e -w @shadowpass/web   # optional headless verification + screenshots
```

Config: `apps/web/.env.example` (`NEXT_PUBLIC_MERCHANT_URL`, pool/token
IDs, merchant address, RPC URL — all public). Merchant CORS:
`WEB_ORIGIN=https://your-web-origin`.

## Deploy readiness (no deploy done — Francis's call)

Topology: **web on Vercel** (root directory = repo root or `apps/web`
with workspace install; it imports `deployments/testnet.json` and copies
circuits from `circuits/artifacts/`, so the build needs the monorepo, not
just `apps/web`) + **merchant on a Node host** (Render/VPS) because it
holds a secret and a persistent proof queue:

- Merchant env: `MERCHANT_SECRET` (secret, dashboard only), `PORT`,
  `WEB_ORIGIN=<web origin>`, `POOL_CONTRACT_ID`, `STELLAR_RPC_URL`,
  `MERCHANT_QUEUE_FILE` on a **persistent disk**.
- **Ephemeral-host caveat:** on a host with an ephemeral filesystem
  (default Render free tier), the queue file resets on restart — proofs
  accepted but not yet settled would be lost (merchants should settle
  often / use a persistent disk or VPS). Settled batches/earned totals
  shown in the UI come from that queue file, so they would also reset.
- Web env: `NEXT_PUBLIC_MERCHANT_URL=https://<merchant host>` (+ pool IDs
  if redeployed). Set `metadataBase`/domain for absolute OG URLs.
- Friendbot/demo wallet and pool are testnet-only; a public demo needs
  the pool's RPC retention window in mind (deposit events age out after
  ~7 days; fresh browsers sync from events — see sdk-report; a fresh
  redeploy+seed before judging is already in the plan).

Decisions for Francis: (1) hosting for web + merchant and domain;
(2) denomination for the public demo — stay 0.01 XLM, move to 0.1 XLM,
or do the USDC constructor swap + manual faucet claim; (3) whether the
merchant settle endpoint stays public on the demo (anyone can trigger
settlement — harmless, it only pays the merchant, but it is a public
button); (4) Freighter click-through test in his Chrome before claiming
it in submission copy.

## Design deviations (and why)

- **0.01 XLM everywhere**, not mockup 1¢/10¢/$1 pills: one fixed
  denomination pool exists; showing unbuyable denominations would be
  fake. Buy card shows the single real pill + explanation.
- **Extra wallet/backup cards** on Wallet screen (demo-wallet setup,
  balance, export/import): required for a judge with nothing installed;
  mockup assumed a connected wallet.
- **Replay bonus card** on Live demo and honest-label paragraph on chain
  screen: brief bonus + honesty rule.
- **"Valid payment proofs 7 of 17"** style counts include unpaid 402
  probes in requests — that's the merchant's real counter semantics.
- Landing page is new (no mockup); it follows the logo sheet (01) and
  brief §9 tokens.

## Known limits

- Freighter path implemented, not verified with the real extension.
- Demo-wallet secret + ticket secrets in localStorage plaintext
  (testnet only, labelled; export/backup provided).
- First proof in a fresh browser downloads 7MB of proving params;
  proving measured 2.2–3.0s in headless Chromium on this VM.
- Merchant stats/batches are per-merchant-server state (queue file);
  a different merchant deployment shows its own numbers.
- Pool anonymity set is the seeded testnet set (~349 unspent at report
  time), stated in UI as the live count.
