/**
 * ShadowPassClient: tickets + tree sync + proving + the x402 fetch wrapper.
 *
 * Typical agent flow:
 *   const client = new ShadowPassClient({ poolId, store, prover: {wasm, zkey}, signer });
 *   await client.buyTickets(10);
 *   const { response, receipt } = await client.fetch("https://shadowpass-merchant.onrender.com/ask", {
 *     method: "POST", headers: {"content-type": "application/json"},
 *     body: JSON.stringify({ q: "..." }),
 *   });
 * The wrapper pays a `shadow-pass` 402 automatically: it picks an unspent
 * ticket, syncs the Merkle tree, proves, retries with `PAYMENT-SIGNATURE`,
 * and marks the ticket spent only when the merchant accepts (2xx).
 */
import { initPoseidon } from "./encoding.js";
import {
  AccountNotFoundError,
  InsufficientBalanceError,
  NoTicketsError,
  PaymentRejectedError,
  TreeSyncError,
  UnknownRootError,
  UnsupportedPaymentError,
} from "./errors.js";
import { MerkleTree } from "./merkle.js";
import { NATIVE_XLM_SAC_TESTNET, PoolClient, type TransactionSigner } from "./pool.js";
import {
  mergeLeaves,
  snapshotUrlLoader,
  type LeafSnapshot,
  type LeafSnapshotLoader,
} from "./snapshot.js";
import { SnarkjsProver, type ProveRequest, type ProveResult, type Prover, type ProverConfig } from "./prover.js";
import {
  exportBackup,
  generateTicket,
  importBackup,
  type SpendRecord,
  type Ticket,
  type TicketStore,
  type TicketStoreState,
} from "./tickets.js";
import {
  STELLAR_TESTNET,
  base64EncodeJson,
  parsePaymentRequired,
  parsePaymentResponse,
  selectShadowPassOption,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
} from "./x402.js";

export interface ShadowPassClientOptions {
  poolId: string;
  store: TicketStore;
  /** snarkjs wasm/zkey locations (paths in Node, URLs in browser), or a custom Prover. */
  prover: ProverConfig | Prover;
  rpcUrl?: string;
  networkPassphrase?: string;
  /** x402 network identifier expected in 402 challenges. Default "stellar:testnet". */
  network?: string;
  /** Default signer for buyTickets (can be overridden per call). */
  signer?: TransactionSigner;
  /** Funded account for read-only pool simulations. Defaults to signer's key. */
  simulationSource?: string;
  /** Merkle depth; read from pool config when omitted (default 20 until known). */
  depth?: number;
  /** First ledger to scan for deposit events on a cold sync. */
  startLedger?: number;
  /** Leaf list (commitment hex, leaf order) to seed a cold sync, e.g. when
   *  early deposits have aged out of the RPC retention window. */
  knownLeaves?: string[];
  /**
   * Published leaf snapshot URL (see snapshot.ts): a same-origin path in the
   * browser (e.g. `/leaves/<poolId>.json`) or an absolute URL in Node.
   * `syncTree` loads it when the local leaf cache is behind, fetches only
   * deposit events from the snapshot's ledger onward, and verifies the
   * rebuilt root against the contract before trusting it. HTTP 404 falls
   * back to event-only sync. This is what keeps cold sync working after
   * early deposits age out of the RPC event-retention window.
   */
  snapshotUrl?: string;
  /**
   * Custom snapshot loader (e.g. reading a local file in Node — see
   * `fileSnapshotLoader` in `@shadowpass/client/node`). Takes precedence
   * over `snapshotUrl`. Return null when no snapshot is published.
   */
  snapshotLoader?: LeafSnapshotLoader;
  /**
   * Never fetch deposit events before this ledger. Exists to simulate an
   * aged-out RPC retention window in tests (set it to the snapshot ledger:
   * sync must then succeed from the snapshot + newer events alone).
   */
  eventFloorLedger?: number;
  /** Tree-sync status for UIs: "syncing" while syncTree runs, then "done"
   *  or "error" with a human-readable message. Never throws into sync. */
  onSyncStatus?: (event: SyncStatusEvent) => void;
  fetchImpl?: typeof fetch;
}

export interface SyncStatusEvent {
  phase: "syncing" | "done" | "error";
  message: string;
}

export interface PaymentReceipt {
  proofHash: string;
  nullifierHash: string;
  root: string;
  merchant: string;
  resource: string;
  /** Settlement status from the merchant's PAYMENT-RESPONSE, e.g. "pending". */
  settlement: string;
  ticketAccepted: boolean;
  proveMs: number;
  /** The exact payment header value sent (proof, not a secret). Exposed for
   *  demos/tests, e.g. replaying it to show the nullifier check rejecting it. */
  paymentHeader: string;
  paymentHeaderName: string;
}

export interface PaidFetchResult {
  response: Response;
  /** Present when a ticket was spent for this request. */
  receipt?: PaymentReceipt;
}

export interface BuyResult {
  tickets: Ticket[];
  depositTxs: string[];
  totalFeeStroops?: string;
}

export class ShadowPassClient {
  readonly pool: PoolClient;
  private readonly store: TicketStore;
  private readonly prover: Prover;
  private readonly network: string;
  private readonly signer?: TransactionSigner;
  private readonly fetchImpl: typeof fetch;
  private depth: number;
  private readonly startLedger?: number;
  private readonly knownLeaves?: string[];
  private readonly snapshotLoader?: LeafSnapshotLoader;
  private readonly eventFloorLedger?: number;
  private readonly onSyncStatus?: (event: SyncStatusEvent) => void;
  private state: TicketStoreState | null = null;
  private tree: MerkleTree | null = null;
  /** Tickets with a proof/payment in flight in this process, so concurrent
   *  fetch() calls never pick the same ticket twice. */
  private readonly reservedTickets = new Set<string>();
  /** Serialises buyTickets: parallel buys from one wallet race on the
   *  account sequence number and one deposit dies NOT_FOUND, stranding
   *  pending tickets (100-scenario finding #20, 2026-12-21). */
  private buyQueue: Promise<unknown> = Promise.resolve();

  constructor(opts: ShadowPassClientOptions) {
    this.pool = new PoolClient({
      poolId: opts.poolId,
      ...(opts.rpcUrl ? { rpcUrl: opts.rpcUrl } : {}),
      ...(opts.networkPassphrase ? { networkPassphrase: opts.networkPassphrase } : {}),
      ...(opts.simulationSource
        ? { simulationSource: opts.simulationSource }
        : opts.signer
          ? { simulationSource: opts.signer.publicKey() }
          : {}),
    });
    this.store = opts.store;
    this.prover = "prove" in opts.prover ? opts.prover : new SnarkjsProver(opts.prover);
    this.network = opts.network ?? STELLAR_TESTNET;
    if (opts.signer) this.signer = opts.signer;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.depth = opts.depth ?? 20;
    if (opts.startLedger !== undefined) this.startLedger = opts.startLedger;
    if (opts.knownLeaves) this.knownLeaves = opts.knownLeaves;
    if (opts.snapshotLoader) this.snapshotLoader = opts.snapshotLoader;
    else if (opts.snapshotUrl)
      this.snapshotLoader = snapshotUrlLoader(opts.snapshotUrl, opts.poolId, this.fetchImpl);
    if (opts.eventFloorLedger !== undefined) this.eventFloorLedger = opts.eventFloorLedger;
    if (opts.onSyncStatus) this.onSyncStatus = opts.onSyncStatus;
  }

  private emitSyncStatus(phase: SyncStatusEvent["phase"], message: string): void {
    try {
      this.onSyncStatus?.({ phase, message });
    } catch {
      /* a UI callback must never break tree sync */
    }
  }

  async init(): Promise<this> {
    await initPoseidon();
    if (!this.state) {
      this.state = await this.store.load();
      if (this.state.pool !== this.pool.poolId)
        throw new Error(
          `ticket store is for pool ${this.state.pool}, client is for ${this.pool.poolId}`,
        );
      if (this.knownLeaves && this.state.leaves.length === 0)
        this.state.leaves = [...this.knownLeaves];
    }
    return this;
  }

  private async ensureState(): Promise<TicketStoreState> {
    await this.init();
    return this.state!;
  }

  private async persist(): Promise<void> {
    await this.store.save(this.state!);
  }

  async tickets(): Promise<Ticket[]> {
    return (await this.ensureState()).tickets;
  }
  async unspentTickets(): Promise<Ticket[]> {
    return (await this.tickets()).filter((t) => t.status === "unspent");
  }
  async unspentCount(): Promise<number> {
    return (await this.unspentTickets()).length;
  }
  async recentSpends(limit = 20): Promise<SpendRecord[]> {
    const state = await this.ensureState();
    return state.spends.slice(-limit).reverse();
  }
  async exportBackup(): Promise<string> {
    return exportBackup(await this.ensureState());
  }
  async importBackup(json: string): Promise<{ added: number; total: number }> {
    const state = await this.ensureState();
    const result = importBackup(state, json);
    await this.persist();
    return result;
  }

  /**
   * Sync the local Merkle tree and verify the root against the contract
   * before proving. Sources, in order: the leaf cache in the ticket store,
   * the published leaf snapshot (when configured and ahead of the cache),
   * and pool `deposit` events from the snapshot/cache ledger onward.
   *
   * The snapshot is what keeps a cold client working after early deposits
   * age out of the RPC event-retention window (~120,960 ledgers / ~7 days
   * on testnet): events alone no longer reach back to leaf 0. Whatever the
   * source, the rebuilt root must equal `latest_root` (or be a known root
   * when deposits landed mid-sync) or sync throws `TreeSyncError` — a
   * wrong snapshot can break sync, never create a fake proof. With no
   * snapshot published (404) this falls back to the original event-only
   * sync; if both sources fail, the error says so.
   */
  async syncTree(opts: { startLedger?: number; knownLeaves?: string[] } = {}): Promise<MerkleTree> {
    this.emitSyncStatus(
      "syncing",
      this.snapshotLoader
        ? "Syncing the ticket pool from snapshot…"
        : "Syncing the ticket pool…",
    );
    try {
      const tree = await this.syncTreeInner(opts);
      this.emitSyncStatus("done", "");
      return tree;
    } catch (err) {
      this.emitSyncStatus(
        "error",
        err instanceof Error ? err.message : "ticket pool sync failed",
      );
      throw err;
    }
  }

  private async syncTreeInner(
    opts: { startLedger?: number; knownLeaves?: string[] },
  ): Promise<MerkleTree> {
    try {
      return await this.syncTreeAttempt(opts, false);
    } catch (err) {
      if (!this.snapshotLoader) throw err;
      // A corrupt/stale snapshot must degrade to event-only sync, not a
      // dead wallet (100-scenario finding #19, 2026-12-21). The fallback
      // is still root-verified against the contract, so it can never
      // make the client trust bad leaves — it only works while the
      // needed events are inside the RPC retention window.
      const first = err instanceof Error ? err.message : String(err);
      console.warn(
        `leaf snapshot sync failed (${first}); retrying from deposit events only`,
      );
      this.emitSyncStatus(
        "syncing",
        "Leaf snapshot did not verify; retrying from deposit events…",
      );
      try {
        return await this.syncTreeAttempt(opts, true);
      } catch (err2) {
        const second = err2 instanceof Error ? err2.message : String(err2);
        throw new TreeSyncError(
          `tree sync failed with snapshot (${first}) and event-only ` +
            `fallback also failed (${second})`,
        );
      }
    }
  }

  private async syncTreeAttempt(
    opts: { startLedger?: number; knownLeaves?: string[] },
    eventOnly: boolean,
  ): Promise<MerkleTree> {
    const state = await this.ensureState();
    if (opts.knownLeaves && opts.knownLeaves.length > state.leaves.length)
      state.leaves = [...opts.knownLeaves];

    let stats = await this.pool.stats();
    if (state.leaves.length === stats.nextLeafIndex) {
      const tree = new MerkleTree(this.depth, state.leaves.map((h) => BigInt("0x" + h)));
      if (tree.root().toString(16).padStart(64, "0") === stats.latestRoot) {
        this.tree = tree;
        this.reconcilePending(state);
        await this.persist();
        return tree;
      }
      // Cached leaves disagree with the chain: fall through to a full resync
      // rather than proving against a bad root.
      state.leaves = [];
      delete state.syncedToLedger;
    } else if (state.leaves.length > stats.nextLeafIndex) {
      // Cache claims more leaves than the pool has: corrupt, discard it.
      state.leaves = [];
      delete state.syncedToLedger;
    }

    let baseLeaves: string[] = state.leaves;
    let baseLedger: number | undefined = state.syncedToLedger;
    let snapshotNote = "";
    let snapshotError: string | null = null;
    let usedSnapshot = false;
    if (!eventOnly && this.snapshotLoader && baseLeaves.length < stats.nextLeafIndex) {
      try {
        const snap: LeafSnapshot | null = await this.snapshotLoader();
        if (snap === null) {
          snapshotNote = "no leaf snapshot published";
        } else if (snap.poolId !== this.pool.poolId) {
          throw new TreeSyncError(
            `leaf snapshot is for pool ${snap.poolId}, not ${this.pool.poolId}`,
          );
        } else if (snap.leaves.length > baseLeaves.length) {
          baseLeaves = [...snap.leaves];
          baseLedger = snap.ledger;
          usedSnapshot = true;
          snapshotNote =
            `leaf snapshot has ${snap.leafCount} leaves covered to ledger ` +
            `${snap.ledger} (generated ${snap.generatedAt})`;
        } else {
          snapshotNote =
            `leaf snapshot (${snap.leafCount} leaves to ledger ${snap.ledger}) ` +
            `is not ahead of the local leaf cache`;
        }
      } catch (err) {
        // Not fatal yet: event-only sync may still work inside the RPC
        // retention window. Only fail if both sources fail.
        snapshotError = err instanceof Error ? err.message : String(err);
      }
    }

    const context = () =>
      `pool has ${stats.nextLeafIndex} deposits` +
      (snapshotNote ? `; ${snapshotNote}` : "") +
      (snapshotError ? `; leaf snapshot load failed: ${snapshotError}` : "");

    // A deposit can land while we sync; retry a few times to reach the
    // latest root instead of failing on a moving target.
    for (let attempt = 0; attempt < 3; attempt++) {
      const health = await this.pool.health();
      const requested =
        opts.startLedger ??
        (baseLeaves.length > 0 ? baseLedger : this.startLedger);
      // Clamp into the retention window (and any simulated floor): the
      // gap check below, not the RPC, decides whether sync is possible.
      const effectiveStart = Math.min(
        Math.max(
          requested ?? health.oldestLedger,
          health.oldestLedger,
          this.eventFloorLedger ?? 0,
        ),
        health.latestLedger,
      );
      const found = await this.pool.fetchDepositLeaves({ startLedger: effectiveStart });

      let leaves: string[];
      try {
        leaves = mergeLeaves(baseLeaves, found.leaves, "tree sync");
      } catch (err) {
        throw new TreeSyncError(
          `${err instanceof Error ? err.message : String(err)} ` +
            `(${context()}; RPC oldest ledger ${health.oldestLedger}, ` +
            `event fetch started at ledger ${effectiveStart})`,
        );
      }

      if (leaves.length < stats.nextLeafIndex) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1000));
          stats = await this.pool.stats();
          continue;
        }
        throw new TreeSyncError(
          `tree sync incomplete: found ${leaves.length} of ${stats.nextLeafIndex} ` +
            `deposit leaves (${context()}; RPC oldest ledger ${health.oldestLedger}, ` +
            `event fetch started at ledger ${effectiveStart}). Early deposits may ` +
            `have aged out of the RPC retention window without a fresh enough ` +
            `leaf snapshot covering them.`,
        );
      }
      if (leaves.length > stats.nextLeafIndex) {
        // Deposits landed after the stats read (or a snapshot/cache from
        // the future): refresh stats once before judging.
        stats = await this.pool.stats();
        if (leaves.length > stats.nextLeafIndex)
          throw new TreeSyncError(
            `tree sync found ${leaves.length} leaves but the pool reports ` +
              `${stats.nextLeafIndex} deposits (${context()}); refusing to ` +
              `trust a leaf list ahead of the chain`,
          );
        if (leaves.length < stats.nextLeafIndex && attempt < 2) {
          baseLeaves = leaves;
          baseLedger = found.latestLedger;
          continue;
        }
      }

      const tree = new MerkleTree(this.depth, leaves.map((h) => BigInt("0x" + h)));
      const rootHex = tree.root().toString(16).padStart(64, "0");
      if (rootHex !== stats.latestRoot && !(await this.pool.isKnownRoot(rootHex)))
        throw new TreeSyncError(
          `synced root ${rootHex} does not match contract latest_root ` +
            `${stats.latestRoot} and is not a known root (${context()}).` +
            (usedSnapshot
              ? " The leaf snapshot does not match the chain; refusing to trust it."
              : ""),
        );
      state.leaves = leaves;
      state.syncedToLedger = found.latestLedger;
      this.tree = tree;
      this.reconcilePending(state);
      await this.persist();
      return tree;
    }
    throw new TreeSyncError(`tree sync did not converge (${context()})`);
  }

  /** Pending tickets whose commitment is in the synced leaves become unspent. */
  private reconcilePending(state: TicketStoreState): void {
    const indexByCommitment = new Map(state.leaves.map((hex, i) => [hex, i]));
    for (const t of state.tickets) {
      const idx = indexByCommitment.get(t.commitment);
      if (idx !== undefined) {
        t.leafIndex = idx;
        if (t.status === "pending") t.status = "unspent";
      }
    }
  }

  /**
   * Buy `n` tickets: generate secrets, persist as pending, deposit in
   * chunks of <=32 (contract cap), activate each chunk only after its
   * deposit confirms, then sync the tree to assign exact leaf indices.
   */
  async buyTickets(n: number, signer?: TransactionSigner): Promise<BuyResult> {
    const run = this.buyQueue.then(() => this.buyTicketsInner(n, signer));
    // Keep the queue alive across failures; each caller still gets its
    // own result/rejection from `run`.
    this.buyQueue = run.catch(() => {});
    return run;
  }

  private async buyTicketsInner(n: number, signer?: TransactionSigner): Promise<BuyResult> {
    const state = await this.ensureState();
    const who = signer ?? this.signer;
    if (!who) throw new Error("buyTickets needs a signer (constructor option or argument)");
    if (!Number.isInteger(n) || n <= 0) throw new Error(`buyTickets: n must be a positive integer, got ${n}`);
    this.pool.setSimulationSource(who.publicKey());

    // Pre-checks BEFORE persisting pending tickets, so a buy that
    // cannot possibly land (unfunded wallet, insufficient balance,
    // dead RPC) fails with a clear typed error and leaves no dead
    // pending tickets behind (stress #33/#34). Balance pre-check
    // applies to the native-XLM SAC pool; other tokens fall through
    // to the deposit simulation, whose SAC error is mapped in
    // PoolClient.deposit.
    const config = await this.pool.config(who.publicKey());
    if (config.token === NATIVE_XLM_SAC_TESTNET) {
      const balance = await this.pool.nativeBalance(who.publicKey());
      if (balance === null) throw new AccountNotFoundError(who.publicKey());
      const ticketCost = config.denomination * BigInt(n);
      // + account reserve (1 XLM) and a fee allowance per deposit chunk.
      const required = ticketCost + 10_000_000n + BigInt(Math.ceil(n / 32)) * 1_000_000n;
      if (balance < required) {
        const fmt = (s: bigint) => `${(Number(s) / 10_000_000).toFixed(7).replace(/0+$/, "").replace(/\.$/, "")} XLM`;
        throw new InsufficientBalanceError(
          `insufficient balance to buy ${n} ticket(s): wallet ${who.publicKey()} holds ` +
            `${fmt(balance)}, needs about ${fmt(required)} ` +
            `(${fmt(ticketCost)} of tickets + 1 XLM account reserve + fees). ` +
            `Fund the wallet or buy fewer tickets.`,
        );
      }
    }
    const statsBefore = await this.pool.stats(who.publicKey());

    const fresh = Array.from({ length: n }, () => generateTicket());
    state.tickets.push(...fresh);
    await this.persist(); // pending first: crash-safe (see tickets.ts)
    const depositTxs: string[] = [];
    let totalFee = 0n;
    let tentativeIndex = statsBefore.nextLeafIndex;
    try {
      for (let i = 0; i < fresh.length; i += 32) {
        const chunk = fresh.slice(i, i + 32);
        const tx = await this.pool.deposit(who, chunk.map((t) => t.commitment));
        depositTxs.push(tx.hash);
        if (tx.feeCharged) totalFee += BigInt(tx.feeCharged);
        for (const t of chunk) {
          t.status = "unspent";
          t.depositTx = tx.hash;
          t.leafIndex = tentativeIndex++;
        }
        await this.persist();
      }
    } catch (err) {
      // Unconfirmed chunks stay "pending" in the store; reconcilePending on
      // the next sync activates any that did land.
      await this.persist();
      throw err;
    }

    // Correct leaf indices against the real tree (concurrent deposits could
    // have interleaved). If sync is impossible right now the tentative
    // indices stand and a later syncTree() will reconcile.
    try {
      await this.syncTree();
    } catch {
      /* tentative indices remain; documented above */
    }
    const result: BuyResult = { tickets: fresh, depositTxs };
    if (totalFee > 0n) result.totalFeeStroops = totalFee.toString();
    return result;
  }

  /** Prove a ticket spend for a merchant + request. Syncs the tree first. */
  async prove(ticket: Ticket, merchant: string, request: ProveRequest): Promise<ProveResult> {
    await this.ensureState();
    const tree = await this.syncTree();
    return this.prover.prove(ticket, merchant, request, tree);
  }

  /**
   * Fetch with automatic `shadow-pass` payment. Non-402 responses pass
   * through untouched. On a 402 offering `shadow-pass` for this pool, pays
   * with one unspent ticket and retries once.
   */
  async fetch(
    url: string | URL,
    init: RequestInit = {},
    opts: { legacyHeader?: boolean } = {},
  ): Promise<PaidFetchResult> {
    const state = await this.ensureState();
    const urlStr = url.toString();
    const method = (init.method ?? "GET").toUpperCase();
    const bodyBytes = bodyToBytes(init.body);

    const first = await this.fetchImpl(urlStr, init);
    if (first.status !== 402) return { response: first };

    const bodyText = await first.clone().text().catch(() => "");
    const required = parsePaymentRequired(first.headers, bodyText);
    if (!required)
      throw new UnsupportedPaymentError("402 response carried no parseable PAYMENT-REQUIRED challenge");
    const option = selectShadowPassOption(required, {
      pool: this.pool.poolId,
      network: this.network,
    });
    if (!option)
      throw new UnsupportedPaymentError(
        `402 challenge did not offer shadow-pass for pool ${this.pool.poolId} on ${this.network} ` +
          `(offered: ${required.accepts.map((a) => `${a.scheme}/${a.network}`).join(", ") || "none"})`,
      );

    const ticket = state.tickets.find(
      (t) =>
        t.status === "unspent" &&
        t.leafIndex !== undefined &&
        !this.reservedTickets.has(t.id),
    );
    if (!ticket) throw new NoTicketsError();
    this.reservedTickets.add(ticket.id);
    try {
      return await this.payAndRetry(urlStr, init, opts, state, option, required, ticket, method, bodyBytes);
    } finally {
      this.reservedTickets.delete(ticket.id);
    }
  }

  private async payAndRetry(
    urlStr: string,
    init: RequestInit,
    opts: { legacyHeader?: boolean },
    state: TicketStoreState,
    option: PaymentRequirements,
    required: PaymentRequired,
    ticket: Ticket,
    method: string,
    bodyBytes: Uint8Array,
  ): Promise<PaidFetchResult> {

    const parsed = new URL(urlStr);
    const path = parsed.pathname + parsed.search;
    const proved = await this.prove(ticket, option.payTo, { method, path, body: bodyBytes });

    const paymentPayload: PaymentPayload = {
      x402Version: 2,
      ...(required.resource ? { resource: required.resource } : {}),
      accepted: option,
      payload: proved.payload,
    };
    const headerName = opts.legacyHeader ? "X-PAYMENT" : "PAYMENT-SIGNATURE";
    const headerValue = opts.legacyHeader
      ? base64EncodeJson({
          x402Version: 1,
          scheme: option.scheme,
          network: option.network,
          payload: proved.payload,
        })
      : base64EncodeJson(paymentPayload);

    const headers = new Headers(init.headers);
    headers.set(headerName, headerValue);
    const retryInit: RequestInit = { ...init, method, headers };
    if (bodyBytes.length > 0 || method !== "GET") retryInit.body = bodyBytes as BodyInit;
    const response = await this.fetchImpl(urlStr, retryInit);

    if (response.status === 402) {
      const text = await response.clone().text().catch(() => "");
      const again = parsePaymentRequired(response.headers, text);
      const reason = again?.error ?? "payment_rejected";
      if (reason === "nullifier_reused") {
        // The ticket is burned (already pending/settled somewhere): never
        // offer it again locally.
        ticket.status = "spent";
        ticket.spentAt = new Date().toISOString();
        await this.persist();
        throw new PaymentRejectedError(reason, 402, "ticket already spent (nullifier reused)");
      }
      if (reason === "unknown_root") throw new UnknownRootError(402);
      throw new PaymentRejectedError(reason, 402);
    }
    if (!response.ok) {
      // Merchant errored after payment was presented; do not mark spent —
      // the proof may not have been queued. Surface the response as-is.
      return { response };
    }

    const paymentResponse = parsePaymentResponse(response.headers);
    ticket.status = "spent";
    ticket.spentAt = new Date().toISOString();
    const receipt: PaymentReceipt = {
      proofHash: paymentResponse?.proofHash ?? proved.proofHash,
      nullifierHash: proved.nullifierHash,
      root: proved.root,
      merchant: option.payTo,
      resource: urlStr,
      settlement: paymentResponse?.settlement ?? "unknown",
      ticketAccepted: paymentResponse?.ticketAccepted ?? true,
      proveMs: proved.proveMs,
      paymentHeader: headerValue,
      paymentHeaderName: headerName,
    };
    state.spends.push({
      at: ticket.spentAt,
      resource: urlStr,
      merchant: option.payTo,
      proofHash: receipt.proofHash,
      nullifierHash: receipt.nullifierHash,
      settlement: receipt.settlement,
    });
    await this.persist();
    (response as Response & { shadowPassReceipt?: PaymentReceipt }).shadowPassReceipt = receipt;
    return { response, receipt };
  }
}

function bodyToBytes(body: BodyInit | null | undefined): Uint8Array {
  if (body === null || body === undefined) return new Uint8Array(0);
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  throw new UnsupportedPaymentError(
    "ShadowPass fetch wrapper supports string/Uint8Array/ArrayBuffer/URLSearchParams bodies " +
      "(the exact bytes are bound into the proof's requestHash)",
  );
}

export type { PaymentRequirements };
