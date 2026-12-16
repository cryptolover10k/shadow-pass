# @shadowpass/web

Next.js + TypeScript web app for ShadowPass (Stellar testnet): landing `/`,
Wallet `/app`, Live demo `/app/demo`, Merchant `/app/merchant`, and
What the chain sees `/app/chain`. Every number comes from the pool
contract, the demo merchant, or the browser's local ticket store.

## Run locally

From the repo root:

```bash
npm install
npm run build            # client/server SDKs + merchant
npm run merchant         # terminal 1: Private Health AI on http://127.0.0.1:4021
npm run web:dev          # terminal 2: web app on http://localhost:3000
```

Production build check:

```bash
npm run web:build
npm run web:start        # http://localhost:3000
```

Open http://localhost:3000/app, create the built-in **testnet demo wallet**
(generated + friendbot-funded in your browser, nothing to install) or
connect Freighter, buy tickets (real testnet deposit), then ask the
private health AI a question in the live demo.

## Configuration

All public, via `NEXT_PUBLIC_*` env vars — see `.env.example`
(`NEXT_PUBLIC_MERCHANT_URL`, pool/token contract IDs, merchant address,
RPC URL). Defaults point at the local merchant and the live testnet pool
in `deployments/testnet.json`.

## Notes

- Proving parameters (`ticket_spend.wasm` 1.8MB + `ticket_spend.zkey`
  5.2MB) are copied from `circuits/artifacts/` into `public/circuits/` by
  `scripts/copy-circuits.mjs` (predev/prebuild) and fetched lazily by
  snarkjs on the first proof — never bundled into JS.
- The heavy SDK (snarkjs, circomlibjs, stellar-sdk) loads via dynamic
  `import()`; the landing page ships none of it. Webpack fallbacks +
  `Buffer`/`process` providers are documented in `next.config.mjs`
  (`next build --webpack`).
- Browser storage, exactly: `localStorage` holds the demo wallet secret
  (testnet only, plaintext — labelled as such in the UI) and the ticket
  store state (ticket secrets are bearer instruments; export/backup is in
  the Wallet). Freighter stores no secret. See `lib/browser-client.ts`.
- Icons/OG image are rendered from the supplied Eclipse ticket SVG:
  `npm run icons -w @shadowpass/web`.
- Headless verification (real deposit → browser proof → settle, plus
  screenshots): `npm run e2e -w @shadowpass/web` with merchant + web
  running. Evidence lands in `docs/screenshots/`.
- Unit tests: `npm run test -w @shadowpass/web`.

Deploy topology and honest limits: `docs/web-report.md`.
