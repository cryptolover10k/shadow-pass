# Private Health AI — ShadowPass demo merchant

`POST /ask { q }` costs one ShadowPass ticket (0.01 XLM on testnet, scheme
`shadow-pass`). Answers are canned and keyword-matched; every response
carries a health disclaimer. Free endpoints: `GET /`, `/health`,
`/suggested-questions`, plus the server SDK's `/__shadowpass/stats`,
`/__shadowpass/batches`, and `POST /__shadowpass/settle`.

```bash
npm run build
npm start            # from this directory, or: npm run merchant (repo root)
```

Merchant keypair: `MERCHANT_SECRET` env var if set, otherwise
`.local/merchant.env` at the repo root (created + friendbot-funded on first
run, testnet only, mode 600, never logged). Proof queue persists in
`.local/merchant-queue.json`. See `.env.example`.
