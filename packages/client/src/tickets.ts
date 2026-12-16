/**
 * Ticket storage abstraction.
 *
 * A ticket is a bearer secret: whoever holds (k, s) can spend it, and losing
 * them loses the ticket. Stores therefore persist secrets only where the
 * host app tells them to (Node file store with mode 600, browser storage in
 * the web app, in-memory for tests) and support explicit export/import for
 * backup. Never log ticket secrets.
 *
 * Crash-safety ordering in `buyTickets`: tickets are first persisted with
 * status "pending" *before* the deposit transaction is broadcast, and only
 * flipped to "unspent" (spendable) after the deposit confirms on-chain.
 * Persisting only after confirmation would lose paid-for tickets if the
 * process died between confirmation and the write; activating before
 * confirmation would let the client try to spend leaves that may never
 * land. Pending tickets are reconciled against the synced Merkle tree:
 * a pending ticket whose commitment is found in the leaves becomes unspent.
 */
import { be32, commitmentOf, nullifierHashOf, randomFieldElement } from "./encoding.js";

export type TicketStatus = "pending" | "unspent" | "spent";

export interface Ticket {
  id: string;
  /** Secret nullifier preimage k (decimal string). Never log or send. */
  k: string;
  /** Secret s (decimal string). Never log or send. */
  s: string;
  /** Poseidon(k, s), 32-byte big-endian hex. This is what goes on-chain. */
  commitment: string;
  /** Poseidon(k, 1), hex. Revealed only when spent. */
  nullifierHash: string;
  /** Merkle leaf index once the deposit has landed. */
  leafIndex?: number;
  status: TicketStatus;
  createdAt: string;
  spentAt?: string;
  depositTx?: string;
}

/** Local-only record of a private spend ("recent private spends" UI). */
export interface SpendRecord {
  at: string;
  resource: string;
  merchant: string;
  proofHash: string;
  nullifierHash: string;
  /** Settlement status reported by the merchant, e.g. "pending". */
  settlement: string;
}

export interface TicketStoreState {
  version: 1;
  pool: string;
  tickets: Ticket[];
  spends: SpendRecord[];
  /** Cached Merkle leaves (commitment hex, leaf order) from the last sync. */
  leaves: string[];
  /** Ledger the leaf cache was synced up to, when known. */
  syncedToLedger?: number;
}

export interface TicketStore {
  load(): Promise<TicketStoreState>;
  save(state: TicketStoreState): Promise<void>;
}

export function emptyState(pool: string): TicketStoreState {
  return { version: 1, pool, tickets: [], spends: [], leaves: [] };
}

/** In-memory store (tests, ephemeral agents). */
export class MemoryTicketStore implements TicketStore {
  private state: TicketStoreState;
  constructor(pool: string, initial?: TicketStoreState) {
    this.state = initial ?? emptyState(pool);
  }
  async load(): Promise<TicketStoreState> {
    return structuredClone(this.state);
  }
  async save(state: TicketStoreState): Promise<void> {
    this.state = structuredClone(state);
  }
}

let idCounter = 0;
function newTicketId(): string {
  const rand = new Uint8Array(8);
  globalThis.crypto.getRandomValues(rand);
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("");
  return `t_${Date.now().toString(36)}_${(idCounter++).toString(36)}_${hex}`;
}

/** Generate a fresh ticket (status "pending" until its deposit confirms). */
export function generateTicket(): Ticket {
  const k = randomFieldElement();
  const s = randomFieldElement();
  return {
    id: newTicketId(),
    k: k.toString(),
    s: s.toString(),
    commitment: be32(commitmentOf(k, s)),
    nullifierHash: be32(nullifierHashOf(k)),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
}

/** Deterministic ticket from explicit secrets (tests / fixtures only). */
export function ticketFromSecrets(k: bigint, s: bigint, leafIndex?: number): Ticket {
  const t: Ticket = {
    id: newTicketId(),
    k: k.toString(),
    s: s.toString(),
    commitment: be32(commitmentOf(k, s)),
    nullifierHash: be32(nullifierHashOf(k)),
    status: leafIndex === undefined ? "pending" : "unspent",
    createdAt: new Date().toISOString(),
  };
  if (leafIndex !== undefined) t.leafIndex = leafIndex;
  return t;
}

export interface TicketBackup {
  format: "shadowpass-ticket-backup";
  version: 1;
  pool: string;
  exportedAt: string;
  tickets: Ticket[];
  spends: SpendRecord[];
}

/**
 * Export a backup JSON string. Contains ticket secrets — treat it like cash:
 * anyone with this file can spend the unspent tickets.
 */
export function exportBackup(state: TicketStoreState): string {
  const backup: TicketBackup = {
    format: "shadowpass-ticket-backup",
    version: 1,
    pool: state.pool,
    exportedAt: new Date().toISOString(),
    tickets: state.tickets,
    spends: state.spends,
  };
  return JSON.stringify(backup, null, 2);
}

/** Parse + validate a backup produced by `exportBackup`. */
export function parseBackup(json: string): TicketBackup {
  const parsed = JSON.parse(json) as Partial<TicketBackup>;
  if (parsed.format !== "shadowpass-ticket-backup" || parsed.version !== 1)
    throw new Error("not a shadowpass ticket backup (format/version mismatch)");
  if (!parsed.pool || !Array.isArray(parsed.tickets))
    throw new Error("ticket backup is missing pool/tickets");
  for (const t of parsed.tickets) {
    if (!t.k || !t.s || !t.commitment || !t.nullifierHash)
      throw new Error("ticket backup contains a malformed ticket");
    // Re-derive public values from the secrets so a tampered backup cannot
    // point a ticket at someone else's leaf.
    const k = BigInt(t.k);
    const s = BigInt(t.s);
    if (be32(commitmentOf(k, s)) !== t.commitment || be32(nullifierHashOf(k)) !== t.nullifierHash)
      throw new Error("ticket backup failed integrity check (commitment/nullifier mismatch)");
  }
  return parsed as TicketBackup;
}

/**
 * Merge a backup into existing state (by commitment). Existing tickets win,
 * except a spent status in either copy is preserved (spent is terminal).
 */
export function importBackup(state: TicketStoreState, json: string): { added: number; total: number } {
  const backup = parseBackup(json);
  if (backup.pool !== state.pool)
    throw new Error(`backup is for pool ${backup.pool}, this store is for ${state.pool}`);
  const byCommitment = new Map(state.tickets.map((t) => [t.commitment, t]));
  let added = 0;
  for (const t of backup.tickets) {
    const existing = byCommitment.get(t.commitment);
    if (!existing) {
      state.tickets.push(t);
      added++;
    } else if (t.status === "spent" && existing.status !== "spent") {
      existing.status = "spent";
      if (t.spentAt) existing.spentAt = t.spentAt;
    } else if (existing.leafIndex === undefined && t.leafIndex !== undefined) {
      existing.leafIndex = t.leafIndex;
      if (existing.status === "pending") existing.status = t.status;
    }
  }
  return { added, total: state.tickets.length };
}
