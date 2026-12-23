# @shadowpass/server

Server SDK for ShadowPass: Express middleware that charges one prepaid ZK
ticket per request via the x402 `shadow-pass` scheme, verifies proofs
off-chain in milliseconds, and settles them in batches on Stellar.

## Usage

```ts
import express from "express";
import { shadowPass } from "@shadowpass/server";
import { KeypairSigner } from "@shadowpass/client/node";

const pay = shadowPass({
  price: "0.1",                    // per request, in asset units (1 ticket)
  payTo: "G...",                    // merchant address; proofs bind to it
  pool: "CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME", // current testnet pool
  asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", // native XLM SAC (testnet)
  network: "stellar:testnet",
  vk: "circuits/artifacts/verification_key.json", // or the VK object
  settler: KeypairSigner.fromSecret(process.env.MERCHANT_SECRET),
  queueFile: ".local/merchant-queue.json",
  settleThreshold: 3,               // optional auto-settle
  // Validate input BEFORE payment is accepted (see below). Without
  // this, a handler that rejects after the middleware runs has
  // already queued the proof — the payer's ticket is burned for a
  // request you never answered.
  validateRequest: (req) => {
    const q = (req.body as { q?: unknown } | undefined)?.q;
    return typeof q === "string" && q.trim() !== ""
      ? null
      : { status: 400, error: "expected JSON body { q: string }" };
  },
});

const app = express();
app.use(pay.router);                // /__shadowpass/stats, /batches, /settle
app.post("/ask", pay, handler);      // paid route; mount before body parsers
```

## Behaviour

- **Validation first (`validateRequest`)**: if provided, it runs on the
  parsed body (`req.body` / `req.rawBody`) before the 402 challenge and
  before any proof is verified, reserved or queued. Return
  `null`/`undefined` to accept, or an error string / `{status, error}`
  to reject. Put every handler input check that does not depend on
  payment here — an empty question rejected only in the handler would
  otherwise burn the payer's ticket (found in testing, 2026-12-21).

- **Unpaid** -> `402` with x402 v2 `PAYMENT-REQUIRED` header (base64
  `PaymentRequired`) and the same object as JSON body:
  `accepts: [{ scheme: "shadow-pass", network: "stellar:testnet",
  amount: "1000000", asset, payTo, maxTimeoutSeconds, extra: { pool,
  denomination, depth } }]`. (`amount` is atomic units; `maxAmountRequired`
  is also emitted for v1 readers.)
- **Paid** (`PAYMENT-SIGNATURE`, or legacy `X-PAYMENT`): recomputes
  `requestHash` from the actual method/path/raw body and `merchantHash`
  from `payTo`; checks the root is known and the nullifier unspent
  on-chain (RPC simulation) and not already pending locally (with an
  in-flight reservation so concurrent replays cannot both pass); verifies
  the Groth16 proof off-chain with snarkjs; persists the proof to the
  queue **before** serving; responds with `PAYMENT-RESPONSE`
  `{ ticketAccepted: true, settlement: "pending", proofHash, ... }`.
  Reused nullifiers get a distinct `nullifier_reused` error and increment
  the `reusedBlocked` counter. Other error codes: `payment_required`,
  `malformed_payment`, `payment_terms_mismatch`, `request_hash_mismatch`,
  `unknown_root`, `invalid_proof`.
- **Settlement**: `pay.settleNow()` drains the queue in `redeem_batch`
  transactions of <=3 proofs (pool cap). The batch is atomic on-chain, so
  on failure the settler simulates singles, drops the bad item(s) with a
  recorded reason, and retries the rest. Optional `settleThreshold` /
  `settleIntervalMs` worker. Batches (tx hash, count, amount, fee, time)
  are recorded in the queue file.
- **Stats**: `pay.stats()` and `GET /__shadowpass/stats` (CORS-enabled, no
  secrets): requests, valid proofs, reused blocked, waiting, earned
  settled, last verify ms, and `payer: "unknown"` — by design.
  `GET /__shadowpass/batches` lists settlement batches.
  `POST /__shadowpass/settle` triggers settlement (demo convenience;
  disable with `settleEndpoint: false` or protect it in production).
- **RPC failure**: if the merchant cannot reach Stellar RPC to check
  the root/nullifier, the paid request gets `503`
  `{error: "rpc_unavailable", retryAfterSeconds: 5}` with a
  `Retry-After` header — never a bare 500. The nullifier reservation
  is released and nothing is queued, so the payer can retry the exact
  same proof once RPC recovers; their ticket is not burned.

## Honest trade-off

Until a batch settles, the same ticket could be shown to two merchants and
only the first to settle gets paid. That is the price of answering in
milliseconds instead of waiting for on-chain verification per request, and
it is acceptable at 0.1-unit ticket size. This server's pending-nullifier
check still blocks reuse at the same merchant immediately.
