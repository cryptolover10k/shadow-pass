# Private Health AI — ShadowPass demo merchant

`POST /ask { q }` costs one ShadowPass ticket (0.1 XLM on testnet, raised from 0.01 on 2026-12-17; scheme
`shadow-pass`). Answers are canned and keyword-matched; every response
carries a health disclaimer. Free endpoints: `GET /`, `/health`,
`/suggested-questions`, plus the server SDK's `/__shadowpass/stats`,
`/__shadowpass/batches`, and `POST /__shadowpass/settle`.

```bash
npm run build
npm start            # from this directory, or: npm run merchant (repo root)
```

Merchant keypair precedence: `MERCHANT_SEED_HEX` env (32-byte ed25519 seed,
64 hex chars or base64 — Render's blueprint `generateValue` mints the base64
form, so the production deploy needs no pasted secret), then `MERCHANT_SECRET`
env, then `.local/merchant.env` at the repo root (created + friendbot-funded
on first run, testnet only, mode 600). The seed/secret is never logged; the
public address is. On boot a missing testnet account is friendbot-funded
automatically (idempotent). Proof queue persists in
`.local/merchant-queue.json` locally; on Render free tier the queue file is
ephemeral, so auto-settle (threshold 3, sweep every 60s; `SETTLE_THRESHOLD` /
`SETTLE_INTERVAL_MS`) keeps the loss window small — see
`docs/deploy-report.md`. Health check: `GET /health`. See `.env.example`.
