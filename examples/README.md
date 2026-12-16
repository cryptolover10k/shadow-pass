# ShadowPass examples

## CLI agent (`agent.ts`)

Pays the Private Health AI demo merchant for 3 questions with ZK tickets,
prints receipts (proof hash, payer hidden), optionally replays a payment
header to show the nullifier check rejecting it, then triggers settlement
and prints the batch transaction.

```bash
npm run merchant          # terminal 1 (repo root)
npm run agent             # terminal 2
npm run agent -- --replay # also demonstrate reused-ticket rejection
```

Agent account + tickets live in gitignored `.local/` (created +
friendbot-funded on first run; reruns reuse stored tickets). Testnet only.
