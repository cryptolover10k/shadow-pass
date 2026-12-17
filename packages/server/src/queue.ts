/**
 * Persistent proof queue + settlement ledger for the merchant server.
 *
 * Crash-safety: an accepted proof is written to the queue (atomic tmp +
 * rename) *before* the HTTP response is served, so a crash after serving
 * cannot lose a paid-for proof. Counters and settlement batches live in the
 * same file so stats survive restarts. The queue contains proofs and
 * nullifiers (public once spent) — no ticket secrets, no payer identity.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EncodedProof } from "@shadowpass/client";

export type QueuedProofStatus = "pending" | "settled" | "dropped";

export interface QueuedProof {
  id: string;
  nullifierHash: string; // hex, no 0x
  root: string;
  requestHash: string;
  /** Soroban-encoded proof (a/b/c hex), ready for redeem_batch. */
  proof: EncodedProof;
  proofHash: string;
  merchant: string;
  amountStroops: string;
  receivedAt: string;
  status: QueuedProofStatus;
  batchTx?: string;
  dropReason?: string;
}

export interface SettlementBatch {
  txHash: string;
  count: number;
  amountStroops: string;
  feeStroops?: string;
  at: string;
  nullifierHashes: string[];
}

export interface QueueCounters {
  requests: number;
  validProofs: number;
  reusedBlocked: number;
  lastVerifyMs: number | null;
}

export interface QueueState {
  version: 1;
  items: QueuedProof[];
  batches: SettlementBatch[];
  counters: QueueCounters;
}

export interface ProofQueueStore {
  load(): QueueState;
  save(state: QueueState): void;
}

export function emptyQueueState(): QueueState {
  return {
    version: 1,
    items: [],
    batches: [],
    counters: { requests: 0, validProofs: 0, reusedBlocked: 0, lastVerifyMs: null },
  };
}

export class MemoryProofQueueStore implements ProofQueueStore {
  private state: QueueState;
  constructor(initial?: QueueState) {
    this.state = initial ?? emptyQueueState();
  }
  load(): QueueState {
    return structuredClone(this.state);
  }
  save(state: QueueState): void {
    this.state = structuredClone(state);
  }
}

/** JSON file store with atomic writes (mode 600). */
export class FileProofQueueStore implements ProofQueueStore {
  constructor(private readonly path: string) {}

  load(): QueueState {
    if (!existsSync(this.path)) return emptyQueueState();
    const parsed = JSON.parse(readFileSync(this.path, "utf8")) as QueueState;
    if (parsed.version !== 1 || !Array.isArray(parsed.items))
      throw new Error(`proof queue at ${this.path} is malformed`);
    parsed.batches ??= [];
    parsed.counters ??= emptyQueueState().counters;
    return parsed;
  }

  save(state: QueueState): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 1) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
    chmodSync(this.path, 0o600);
  }
}

/**
 * The queue itself: pending-nullifier index, counters, batches.
 * All mutations persist synchronously through the store before returning.
 */
export class ProofQueue {
  readonly state: QueueState;
  /** Nullifiers reserved by in-flight verifications (not yet queued). */
  private readonly inFlight = new Set<string>();

  constructor(private readonly store: ProofQueueStore) {
    this.state = store.load();
    // Restored pending proofs were already honoured by a previous process
    // but are not settled on-chain yet. Reserve their nullifiers up front
    // so the same ticket cannot be served twice after a restart while the
    // boot settle (middleware) is still in flight. Settled items need no
    // reservation (spent on-chain; hasNullifier also covers them), and
    // markSettled/markDropped release the reservation again.
    for (const item of this.state.items) {
      if (item.status === "pending") this.inFlight.add(item.nullifierHash);
    }
  }

  private persist(): void {
    this.store.save(this.state);
  }

  /** True if this nullifier is queued (pending/settled) or being verified. */
  hasNullifier(nullifierHash: string): boolean {
    if (this.inFlight.has(nullifierHash)) return true;
    return this.state.items.some(
      (i) => i.nullifierHash === nullifierHash && i.status !== "dropped",
    );
  }

  /**
   * Reserve a nullifier before async checks so two concurrent requests with
   * the same ticket cannot both pass. Returns false if already taken.
   */
  reserve(nullifierHash: string): boolean {
    if (this.hasNullifier(nullifierHash)) return false;
    this.inFlight.add(nullifierHash);
    return true;
  }

  release(nullifierHash: string): void {
    this.inFlight.delete(nullifierHash);
  }

  enqueue(item: QueuedProof): void {
    this.state.items.push(item);
    this.inFlight.delete(item.nullifierHash);
    this.persist();
  }

  pending(): QueuedProof[] {
    return this.state.items.filter((i) => i.status === "pending");
  }

  markSettled(items: QueuedProof[], batch: SettlementBatch): void {
    for (const item of items) {
      item.status = "settled";
      item.batchTx = batch.txHash;
      this.inFlight.delete(item.nullifierHash);
    }
    this.state.batches.push(batch);
    this.persist();
  }

  markDropped(item: QueuedProof, reason: string): void {
    item.status = "dropped";
    item.dropReason = reason;
    this.inFlight.delete(item.nullifierHash);
    this.persist();
  }

  countRequest(): void {
    this.state.counters.requests++;
    this.persist();
  }
  countValidProof(verifyMs: number): void {
    this.state.counters.validProofs++;
    this.state.counters.lastVerifyMs = verifyMs;
    this.persist();
  }
  countReusedBlocked(): void {
    this.state.counters.reusedBlocked++;
    this.persist();
  }

  earnedSettledStroops(): bigint {
    return this.state.batches.reduce((acc, b) => acc + BigInt(b.amountStroops), 0n);
  }
}
