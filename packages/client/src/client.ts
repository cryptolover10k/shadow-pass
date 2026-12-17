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
  NoTicketsError,
  PaymentRejectedError,
  TreeSyncError,
  UnknownRootError,
  UnsupportedPaymentError,
} from "./errors.js";
import { MerkleTree } from "./merkle.js";
import { PoolClient, type TransactionSigner } from "./pool.js";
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
  fetchImpl?: typeof fetch;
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
  private state: TicketStoreState | null = null;
  private tree: MerkleTree | null = null;
  /** Tickets with a proof/payment in flight in this process, so concurrent
   *  fetch() calls never pick the same ticket twice. */
  private readonly reservedTickets = new Set<string>();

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
   * Sync the local Merkle tree from pool deposit events and verify the root
   * against the contract's `latest_root`. Leaves are cached in the ticket
   * store, so later syncs only fetch new events. Throws `TreeSyncError` if
   * the leaves cannot be completed (e.g. aged out of RPC retention with no
   * cached/supplied leaf list) or the root does not match.
   */
  async syncTree(opts: { startLedger?: number; knownLeaves?: string[] } = {}): Promise<MerkleTree> {
    const state = await this.ensureState();
    if (opts.knownLeaves && opts.knownLeaves.length > state.leaves.length)
      state.leaves = [...opts.knownLeaves];

    const stats = await this.pool.stats();
    if (state.leaves.length === stats.nextLeafIndex) {
      const tree = new MerkleTree(this.depth, state.leaves.map((h) => BigInt("0x" + h)));
      if (tree.root().toString(16).padStart(64, "0") === stats.latestRoot) {
        this.tree = tree;
        this.reconcilePending(state);
        await this.persist();
        return tree;
      }
      // Cached leaves disagree with the chain: fall through to a full resync
      // from events (keeping nothing) rather than proving against a bad root.
      state.leaves = [];
      delete state.syncedToLedger;
    }

    const startLedger =
      opts.startLedger ??
      (state.leaves.length > 0 ? state.syncedToLedger : this.startLedger);
    const { leaves: found, latestLedger, oldestLedger } = await this.pool.fetchDepositLeaves({
      ...(startLedger !== undefined ? { startLedger } : {}),
      knownLeafCount: state.leaves.length,
    });

    const merged = new Map<number, string>();
    state.leaves.forEach((hex, i) => merged.set(i, hex));
    for (const [idx, hex] of found) merged.set(idx, hex);

    if (merged.size < stats.nextLeafIndex) {
      throw new TreeSyncError(
        `tree sync incomplete: found ${merged.size} of ${stats.nextLeafIndex} deposit leaves ` +
          `(RPC oldest ledger ${oldestLedger}). Early deposits may have aged out of the ` +
          `retention window; supply knownLeaves or a startLedger inside the window plus the earlier leaves.`,
      );
    }
    const leaves: string[] = [];
    for (let i = 0; i < stats.nextLeafIndex; i++) {
      const hex = merged.get(i);
      if (!hex) throw new TreeSyncError(`tree sync missing leaf ${i} of ${stats.nextLeafIndex}`);
      leaves.push(hex);
    }
    const tree = new MerkleTree(this.depth, leaves.map((h) => BigInt("0x" + h)));
    const rootHex = tree.root().toString(16).padStart(64, "0");
    if (rootHex !== stats.latestRoot)
      throw new TreeSyncError(
        `synced root ${rootHex} does not match contract latest_root ${stats.latestRoot}`,
      );
    state.leaves = leaves;
    state.syncedToLedger = latestLedger;
    this.tree = tree;
    this.reconcilePending(state);
    await this.persist();
    return tree;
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
    const state = await this.ensureState();
    const who = signer ?? this.signer;
    if (!who) throw new Error("buyTickets needs a signer (constructor option or argument)");
    if (!Number.isInteger(n) || n <= 0) throw new Error(`buyTickets: n must be a positive integer, got ${n}`);
    this.pool.setSimulationSource(who.publicKey());

    const fresh = Array.from({ length: n }, () => generateTicket());
    state.tickets.push(...fresh);
    await this.persist(); // pending first: crash-safe (see tickets.ts)

    const statsBefore = await this.pool.stats(who.publicKey());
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
