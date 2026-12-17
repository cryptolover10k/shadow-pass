/**
 * Published leaf snapshots: the fix for RPC event-retention aging.
 *
 * Soroban RPC `getEvents` only retains a finite window (~120,960 ledgers,
 * about 7 days on testnet at time of writing). A pool that lives longer
 * than that cannot be tree-synced from events alone by a cold client: the
 * early `deposit` events are simply gone. So the deposit leaves (public
 * Poseidon commitments, in leaf order — no secrets) are also published as
 * a snapshot file, refreshed daily by `scripts/snapshot-leaves.mjs`:
 *
 *   { poolId, generatedAt, ledger, leafCount, leaves: [hex, ...] }
 *
 * `ledger` is the ledger the snapshot covers up to: every deposit in
 * ledgers <= `ledger` is in `leaves`. A client loads the snapshot, fetches
 * only deposit events from `ledger` onward (overlap is fine — leaves merge
 * by index), rebuilds the tree, and verifies the root against the
 * contract (`latest_root` / `is_known_root`) before trusting it. A wrong
 * or stale snapshot therefore cannot create fake proofs; at worst it fails
 * sync loudly with `TreeSyncError`.
 */
import { TreeSyncError } from "./errors.js";

export interface LeafSnapshot {
  poolId: string;
  /** ISO timestamp the snapshot was generated. */
  generatedAt: string;
  /** Covered up to this ledger (inclusive); fetch newer events from here. */
  ledger: number;
  leafCount: number;
  /** Commitment hex (64 chars, no 0x), in leaf order. */
  leaves: string[];
}

/**
 * Loads a leaf snapshot, or returns null when none is published (HTTP 404).
 * Throwing means "snapshot exists but could not be read/parsed"; the client
 * then still tries an event-only sync and only fails if both sources fail.
 */
export type LeafSnapshotLoader = () => Promise<LeafSnapshot | null>;

const HEX64 = /^[0-9a-fA-F]{64}$/;

/** Validate untrusted snapshot JSON. Throws `TreeSyncError` on any problem. */
export function parseLeafSnapshot(raw: unknown, expectedPoolId?: string): LeafSnapshot {
  const fail = (why: string): never => {
    throw new TreeSyncError(`leaf snapshot is unusable: ${why}`);
  };
  if (raw === null || typeof raw !== "object") fail("not a JSON object");
  const s = raw as Record<string, unknown>;
  if (typeof s.poolId !== "string" || s.poolId.length === 0) fail("missing poolId");
  if (expectedPoolId && s.poolId !== expectedPoolId)
    fail(`poolId ${String(s.poolId)} does not match pool ${expectedPoolId}`);
  if (typeof s.generatedAt !== "string" || Number.isNaN(Date.parse(s.generatedAt)))
    fail("missing/invalid generatedAt");
  if (!Number.isInteger(s.ledger) || (s.ledger as number) < 0)
    fail("missing/invalid ledger");
  if (!Array.isArray(s.leaves)) fail("missing leaves array");
  const leaves = s.leaves as unknown[];
  for (let i = 0; i < leaves.length; i++) {
    if (typeof leaves[i] !== "string" || !HEX64.test(leaves[i] as string))
      fail(`leaf ${i} is not 64-char hex`);
  }
  if (s.leafCount !== leaves.length)
    fail(`leafCount ${String(s.leafCount)} != leaves.length ${leaves.length}`);
  return {
    poolId: s.poolId as string,
    generatedAt: s.generatedAt as string,
    ledger: s.ledger as number,
    leafCount: leaves.length,
    leaves: (leaves as string[]).map((h) => h.toLowerCase()),
  };
}

/**
 * Merge base leaves (snapshot and/or local cache, in leaf order) with
 * deposit-event leaves keyed by leaf index. Returns the contiguous leaf
 * list starting at index 0. Throws `TreeSyncError` on a gap (missing
 * indices — e.g. deposits that aged out of RPC before any snapshot covered
 * them) or on a conflict (same index, different commitment — a corrupt
 * snapshot/cache). Overlap duplicates with identical values are fine.
 */
export function mergeLeaves(
  baseLeaves: readonly string[],
  eventLeaves: ReadonlyMap<number, string>,
  context = "tree sync",
): string[] {
  const merged = new Map<number, string>();
  baseLeaves.forEach((hex, i) => merged.set(i, hex.toLowerCase()));
  for (const [idx, hex] of eventLeaves) {
    const lower = hex.toLowerCase();
    const existing = merged.get(idx);
    if (existing !== undefined && existing !== lower)
      throw new TreeSyncError(
        `${context}: leaf ${idx} conflict — snapshot/cache has ${existing.slice(0, 16)}…, ` +
          `deposit event has ${lower.slice(0, 16)}…. Refusing to sync against a corrupt leaf list.`,
      );
    merged.set(idx, lower);
  }
  let max = -1;
  for (const idx of merged.keys()) if (idx > max) max = idx;
  const leaves: string[] = [];
  const missing: number[] = [];
  for (let i = 0; i <= max; i++) {
    const hex = merged.get(i);
    if (hex === undefined) missing.push(i);
    else leaves.push(hex);
  }
  if (missing.length > 0) {
    const shown =
      missing.length <= 8
        ? missing.join(", ")
        : `${missing[0]}…${missing[missing.length - 1]} (${missing.length} leaves)`;
    throw new TreeSyncError(
      `${context}: missing deposit leaf indices ${shown} of ${max + 1}. ` +
        `Those deposits are neither in the leaf snapshot/cache nor in the RPC ` +
        `event-retention window; a fresher snapshot (scripts/snapshot-leaves.mjs) is needed.`,
    );
  }
  return leaves;
}

/**
 * Snapshot loader backed by `fetch` (browser same-origin path or absolute
 * URL in Node). HTTP 404 means "no snapshot published" and resolves null so
 * the client falls back to event-only sync; other failures throw.
 */
export function snapshotUrlLoader(
  url: string,
  poolId: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): LeafSnapshotLoader {
  return async () => {
    const res = await fetchImpl(url);
    if (res.status === 404) return null;
    if (!res.ok)
      throw new TreeSyncError(`leaf snapshot fetch ${url} failed: HTTP ${res.status}`);
    const raw: unknown = await res.json().catch(() => {
      throw new TreeSyncError(`leaf snapshot at ${url} is not valid JSON`);
    });
    return parseLeafSnapshot(raw, poolId);
  };
}
