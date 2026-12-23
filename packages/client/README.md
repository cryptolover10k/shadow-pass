# @shadowpass/client

Client SDK for ShadowPass: buy prepaid ZK tickets into a Stellar pool, then
pay `shadow-pass` x402 challenges with zero-knowledge proofs that reveal a
nullifier but not which ticket (or wallet) paid.

Browser-compatible core (`@shadowpass/client`); Node-only file store and
keypair signer live under `@shadowpass/client/node`. The core has no
Node-only imports, so the web app can use the same code with a Freighter
signer implementing the `TransactionSigner` interface.

## Usage

```ts
import { ShadowPassClient } from "@shadowpass/client";
import { FileTicketStore, KeypairSigner } from "@shadowpass/client/node";

const poolId = "CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME";
const client = new ShadowPassClient({
  poolId,
  store: new FileTicketStore(".local/agent-tickets.json", poolId),
  prover: {
    wasm: "circuits/artifacts/ticket_spend.wasm", // path in Node, URL in browser
    zkey: "circuits/artifacts/ticket_spend.zkey",
  },
  signer: KeypairSigner.fromSecret(process.env.AGENT_SECRET),
  // Published leaf snapshot: keeps cold tree sync working after early
  // deposits age out of the RPC event-retention window (~7 days).
  // Root-verified client-side; omit only for a young pool / local dev.
  snapshotUrl:
    "https://shadowpass.govmind.xyz/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json",
});

await client.buyTickets(10);              // deposit 10 x 0.1 XLM, chunked <=32/tx
const { response, receipt } = await client.fetch("https://shadowpass-merchant.onrender.com/ask", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ q: "What helps with anxiety at night?" }),
});
console.log(receipt.proofHash, receipt.settlement); // payer never revealed
console.log(await client.unspentCount(), await client.recentSpends());
const backup = await client.exportBackup();  // contains secrets: treat as cash
```

## What it does

- **Tickets** (`generateTicket`, `TicketStore`, `MemoryTicketStore`,
  `FileTicketStore`): secrets `(k, s)` stay local; only
  `commitment = Poseidon(k, s)` goes on-chain. Export/import backup JSON
  with integrity checks; spent tracking; local-only recent-spends log.
- **Tree sync** (`syncTree`): rebuilds the Poseidon Merkle tree from pool
  `deposit` events via RPC `getEvents` (paginated), caches leaves in the
  ticket store, and verifies the root against the contract's `latest_root`
  (or `is_known_root`) before proving. RPC retention is finite (~120,960
  ledgers / ~7 days on testnet at time of writing), so a cold client whose
  pool's early deposits aged out cannot sync from events alone. For that,
  pass `snapshotUrl` (browser same-origin path or absolute URL) or
  `snapshotLoader` (e.g. `fileSnapshotLoader` from
  `@shadowpass/client/node`): the client loads the published leaf snapshot
  (`{poolId, generatedAt, ledger, leafCount, leaves}`, refreshed daily by
  `scripts/snapshot-leaves.mjs`), fetches only events from the snapshot
  ledger onward, merges by leaf index, and root-verifies before trusting
  it — a wrong snapshot fails sync loudly (`TreeSyncError`), it cannot
  create a fake proof. No snapshot (404) falls back to event-only sync.
  `knownLeaves`/`startLedger` still work for manual seeding, and
  `onSyncStatus` reports syncing/done/error for UIs.
- **buyTickets(n)**: persists tickets as `pending` before broadcasting,
  deposits in chunks of <=32 (contract cap), activates each chunk only
  after confirmation, then syncs to assign exact leaf indices. Pending
  tickets found in the synced tree are reconciled to `unspent`.
- **prove(ticket, merchant, request)**: snarkjs Groth16 (`ticket_spend`,
  depth 20; ~2.2-2.8s in Node measured). Public inputs bind the proof to
  the Merkle root, nullifier, merchant, and exact method+path+body.
- **fetch(url, init)**: pays a `shadow-pass` 402 automatically
  (x402 v2 `PAYMENT-REQUIRED`/`PAYMENT-SIGNATURE`, body fallback for v1,
  `legacyHeader: true` sends `X-PAYMENT`). Marks the ticket spent only on
  merchant acceptance; typed errors (`NoTicketsError`, `UnknownRootError`,
  `PaymentRejectedError`, `UnsupportedPaymentError`, `TreeSyncError`,
  `RpcUnavailableError` — RPC unreachable, retryable, distinct from
  `AccountNotFoundError` for a never-funded wallet, and
  `InsufficientBalanceError` when a buy exceeds the wallet balance;
  both buy failures are pre-checked before any ticket is persisted).
- **PoolClient**: pool views (`stats`, `config`, `isKnownRoot`, `isSpent`),
  `deposit`, `redeemBatch`, event fetching. Signing goes through the
  `TransactionSigner` interface (`publicKey()` + Freighter-shaped
  `signTransaction(xdr, opts)`); spending needs no wallet signature at all.

Encoding spec (must match the contract and circuit; shared vectors in
`test-vectors/`): see `src/encoding.ts`.
