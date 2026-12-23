/**
 * `@shadowpass/server` — Express middleware for the x402 `shadow-pass` scheme.
 *
 *   const pay = shadowPass({
 *     price: "0.1",                 // per request, in asset units
 *     payTo: "G...",                 // merchant address (proofs bind to it)
 *     pool: "C...",                  // ShadowPass pool contract id
 *     asset: "C...",                 // token SAC id (native XLM SAC on testnet)
 *     network: "stellar:testnet",
 *     vk,                            // snarkjs verification key (object or path)
 *     settler,                       // TransactionSigner for redeem_batch
 *     queueFile: ".local/merchant-queue.json",
 *   });
 *   app.use(pay.router);             // GET /__shadowpass/stats + /batches,
 *                                    // POST /__shadowpass/settle
 *   app.use("/ask", pay);            // paid route(s)
 *
 * Flow: unpaid -> 402 (x402 v2 `PAYMENT-REQUIRED` header + JSON body);
 * paid -> recompute requestHash from the actual method/path/raw body,
 * merchantHash from `payTo`, check root known + nullifier unspent on-chain
 * and not pending locally, verify the Groth16 proof off-chain, persist it to
 * the settlement queue, then serve with a `PAYMENT-RESPONSE` header.
 * Settlement is batched (<=3 proofs/tx, the pool cap) via `settleNow()`, an
 * optional threshold, and/or an optional interval worker. On boot, proofs
 * restored from the queue are settled before new paid requests are served
 * (bounded wait, then 503 + retry hint; failure keeps them queued for the
 * sweep) and their nullifiers are reserved from the moment the queue loads,
 * so a restart cannot serve a served-but-unsettled ticket twice — as long
 * as the queue file itself survived the restart.
 *
 * Raw body: mount this middleware *before* any body parser on paid routes —
 * it reads the raw bytes itself (the proof binds to them) and populates
 * `req.body` (parsed JSON when applicable) + `req.rawBody` for handlers.
 * If a parser already ran, it falls back to `req.rawBody` when present, else
 * re-serialises `req.body` (documented footgun: key order must match).
 */
import { readFileSync } from "node:fs";
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import * as snarkjs from "snarkjs";
import {
  RpcUnavailableError,
  STELLAR_TESTNET,
  isRpcTransportError,
  base64DecodeJson,
  base64EncodeJson,
  be32,
  encodeProof,
  fromBe32,
  initPoseidon,
  merchantHash,
  proofHashOf,
  requestHash,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type RedeemItem,
  type ShadowPassPayload,
  type SnarkProof,
  type SnarkVerificationKey,
  type TransactionSigner,
} from "@shadowpass/client";
import { StellarPoolChain, type PoolChain } from "./chain.js";
import {
  FileProofQueueStore,
  MemoryProofQueueStore,
  ProofQueue,
  type ProofQueueStore,
  type QueuedProof,
  type SettlementBatch,
} from "./queue.js";

export interface ShadowPassServerOptions {
  /** Price per request in asset units, e.g. "0.1". One ticket per request. */
  price?: string;
  /** Ticket denomination in atomic units; overrides `price` when set. */
  denominationStroops?: bigint | string;
  assetDecimals?: number;
  payTo: string;
  pool: string;
  /** Token SAC contract id the pool pays out in. */
  asset: string;
  network?: string;
  depth?: number;
  /** snarkjs verification key object, or a path to verification_key.json. */
  vk: SnarkVerificationKey | string;
  rpcUrl?: string;
  networkPassphrase?: string;
  /** Signer that submits redeem_batch (normally the merchant key). */
  settler: TransactionSigner;
  /** Queue persistence: a file path, a store, or in-memory when omitted. */
  queueFile?: string;
  queueStore?: ProofQueueStore;
  /** Injectable chain access (tests). Defaults to StellarPoolChain. */
  chain?: PoolChain;
  resourceDescription?: string;
  maxTimeoutSeconds?: number;
  /** Auto-settle when this many proofs are waiting. */
  settleThreshold?: number;
  /** Auto-settle on this interval (ms) when proofs are waiting. */
  settleIntervalMs?: number;
  /**
   * Settle proofs restored from the queue at construction before serving
   * new paid requests (default true). A previous process may have honoured
   * those proofs without settling them; settling first means their
   * nullifiers are spent on-chain before any new ticket is accepted, so a
   * served-but-unsettled ticket cannot be served twice after a restart.
   * Paid requests wait for the first boot-settle attempt (bounded by
   * `bootSettleTimeoutMs`, then 503 with a retry hint); unpaid requests
   * still get their 402 challenge immediately. If the attempt fails the
   * proofs stay queued for the interval sweep / manual settle — they are
   * never silently dropped — and paid requests are served again.
   */
  bootSettle?: boolean;
  /** Max ms a paid request waits for the boot settle (default 30_000). */
  bootSettleTimeoutMs?: number;
  /** Expose POST /__shadowpass/settle (default true; protect it in production). */
  settleEndpoint?: boolean;
  /**
   * CORS origin(s) allowed to call the paid route + stats endpoints from a
   * browser. Default "*" (public demo APIs); set to your web origin in
   * production, e.g. "https://shadowpass.example".
   */
  corsOrigin?: string | string[];
  logger?: (msg: string) => void;
  /**
   * Validate the request (parsed body on `req.body`, raw bytes on
   * `req.rawBody`) BEFORE any payment is accepted. Return null/undefined
   * to accept, or an error string / {status, error} to reject. Rejection
   * happens before the 402 challenge and before any proof is verified,
   * reserved or queued, so a malformed request can never burn a ticket
   * (100-scenario finding #47, 2026-12-21: an empty question queued a
   * proof, then the handler 400'd). Put every handler input check that
   * does not depend on payment here.
   */
  validateRequest?: (
    req: Request,
  ) =>
    | string
    | { status?: number; error: string; message?: string }
    | null
    | undefined
    | Promise<string | { status?: number; error: string; message?: string } | null | undefined>;
}

export interface ShadowPassStats {
  payTo: string;
  pool: string;
  network: string;
  denominationStroops: string;
  requests: number;
  validProofs: number;
  reusedBlocked: number;
  waiting: number;
  waitingStroops: string;
  earnedSettledStroops: string;
  earnedSettled: string;
  batches: number;
  lastVerifyMs: number | null;
  /** True while a settlement (boot, threshold, sweep, manual) is running. */
  settling: boolean;
  /** True only during the first settle attempt for restored proofs. */
  bootSettling: boolean;
  /** Who paid? The whole point: the server cannot know. */
  payer: "unknown";
}

/** Outcome of the boot settle of restored proofs (see `bootSettle`). */
export interface BootSettleResult {
  /** Pending proofs found in the queue at construction. */
  restored: number;
  settled: number;
  dropped: { nullifierHash: string; reason: string }[];
  /** Proofs still pending after the attempt (kept for the sweep). */
  waiting: number;
  /** Set when the attempt failed; proofs remain queued, never dropped. */
  error?: string;
}

export interface SettleResult {
  batches: SettlementBatch[];
  settled: number;
  dropped: { nullifierHash: string; reason: string }[];
  waiting: number;
}

export interface ShadowPassHandler extends RequestHandler {
  router: Router;
  /** Warm Poseidon + snarkjs verifier so the first paid request is not the
   *  cold one (measured 4,994ms cold in production vs ~13ms warm).
   *  Resolves with the warm-up duration in ms. Call before listen(). */
  warmUp(): Promise<number>;
  stats(): ShadowPassStats;
  batches(): SettlementBatch[];
  settleNow(): Promise<SettleResult>;
  /**
   * Resolves when the boot settle of restored proofs has finished its
   * first attempt (immediately, with restored=0, when the queue was empty
   * or bootSettle is off). Never rejects: failure is in `error`, and the
   * proofs stay queued for the sweep. Listening/health need not wait for
   * this — only paid requests are gated, and only for a bounded time.
   */
  bootSettled: Promise<BootSettleResult>;
  close(): void;
}

const MAX_BODY_BYTES = 1_000_000;

class BodyTooLargeError extends Error {
  constructor() {
    super("request body too large");
    this.name = "BodyTooLargeError";
  }
}

function priceToStroops(price: string, decimals: number): bigint {
  const m = price.match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`invalid price "${price}" (expected e.g. "0.1")`);
  const frac = (m[2] ?? "").padEnd(decimals, "0");
  if (frac.length > decimals && /[^0]/.test(frac.slice(decimals)))
    throw new Error(`price "${price}" has more than ${decimals} decimal places`);
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt(frac.slice(0, decimals) || "0");
}

function stroopsToDecimal(stroops: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = stroops / base;
  const frac = (stroops % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Protocol as the client saw it: x-forwarded-proto behind a proxy
 *  (Render), else Express's req.protocol (which honours trust proxy). */
function forwardedProto(req: Request): string {
  const fwd = req.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return fwd === "https" || fwd === "http" ? fwd : req.protocol;
}

function cors(res: Response, req?: Request, allowed: string | string[] = "*"): void {
  const origin = req?.get("origin");
  let allow = "*";
  if (allowed !== "*") {
    const list = Array.isArray(allowed) ? allowed : [allowed];
    allow = origin && list.includes(origin) ? origin : list[0]!;
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Origin", allow);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, payment-signature, x-payment");
  res.setHeader("Access-Control-Expose-Headers", "payment-required, payment-response, x-payment-response");
}

async function readRawBody(req: Request): Promise<Buffer> {
  const withRaw = req as Request & { rawBody?: Buffer };
  if (withRaw.rawBody) return withRaw.rawBody;
  if ((req as { readableEnded?: boolean }).readableEnded) {
    // A body parser already consumed the stream. Re-serialise as a fallback.
    // (Not req.complete: a small body can be fully received/buffered —
    // complete=true — before we read it, and the stream still yields it;
    // treating that as consumed silently replaced the body with {}.)
    if (req.body === undefined || req.body === null) return Buffer.alloc(0);
    return Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body), "utf8");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      // Drain (discarding) instead of throwing mid-stream: abandoning an
      // unread body poisons the keep-alive socket and the client's next
      // request dies with "fetch failed" (scenario #49 after #48).
      // Bound the drain so an endless body cannot pin the connection.
      tooLarge = true;
      chunks.length = 0;
      if (total > MAX_BODY_BYTES * 5) {
        req.destroy();
        break;
      }
      continue;
    }
    chunks.push(buf);
  }
  if (tooLarge) throw new BodyTooLargeError();
  return Buffer.concat(chunks);
}

let queueId = 0;

export function shadowPass(opts: ShadowPassServerOptions): ShadowPassHandler {
  const decimals = opts.assetDecimals ?? 7;
  const denomination =
    opts.denominationStroops !== undefined
      ? BigInt(opts.denominationStroops)
      : priceToStroops(opts.price ?? "0.1", decimals);
  const network = opts.network ?? STELLAR_TESTNET;
  const depth = opts.depth ?? 20;
  const vk: SnarkVerificationKey =
    typeof opts.vk === "string"
      ? (JSON.parse(readFileSync(opts.vk, "utf8")) as SnarkVerificationKey)
      : opts.vk;
  const queue = new ProofQueue(
    opts.queueStore ??
      (opts.queueFile ? new FileProofQueueStore(opts.queueFile) : new MemoryProofQueueStore()),
  );
  const chain: PoolChain =
    opts.chain ??
    new StellarPoolChain({
      poolId: opts.pool,
      payTo: opts.payTo,
      settler: opts.settler,
      ...(opts.rpcUrl ? { rpcUrl: opts.rpcUrl } : {}),
      ...(opts.networkPassphrase ? { networkPassphrase: opts.networkPassphrase } : {}),
    });
  const log = opts.logger ?? (() => {});

  function requirements(req: Request): PaymentRequirements {
    return {
      scheme: "shadow-pass",
      network,
      amount: denomination.toString(),
      maxAmountRequired: denomination.toString(),
      asset: opts.asset,
      payTo: opts.payTo,
      maxTimeoutSeconds: opts.maxTimeoutSeconds ?? 300,
      extra: {
        pool: opts.pool,
        denomination: denomination.toString(),
        depth,
        assetDecimals: decimals,
      },
    };
  }

  function send402(req: Request, res: Response, error: string): void {
    const body: PaymentRequired = {
      x402Version: 2,
      error,
      resource: {
        url: `${forwardedProto(req)}://${req.get("host") ?? "localhost"}${req.originalUrl}`,
        ...(opts.resourceDescription ? { description: opts.resourceDescription } : {}),
        mimeType: "application/json",
      },
      accepts: [requirements(req)],
    };
    cors(res, req, opts.corsOrigin);
    res.setHeader("PAYMENT-REQUIRED", base64EncodeJson(body));
    res.status(402).json(body);
  }

  async function settleQueue(): Promise<SettleResult> {
    const result: SettleResult = { batches: [], settled: 0, dropped: [], waiting: 0 };
    for (let guard = 0; guard < 100; guard++) {
      const pending = queue.pending();
      if (pending.length === 0) break;
      const batchItems = pending.slice(0, 3);
      const redeemItems: RedeemItem[] = batchItems.map((i) => ({
        proof: i.proof,
        root: i.root,
        nullifierHash: i.nullifierHash,
        requestHash: i.requestHash,
      }));
      try {
        const tx = await chain.redeemBatch(redeemItems);
        const batch: SettlementBatch = {
          txHash: tx.hash,
          count: batchItems.length,
          amountStroops: (denomination * BigInt(batchItems.length)).toString(),
          at: new Date().toISOString(),
          nullifierHashes: batchItems.map((i) => i.nullifierHash),
          ...(tx.feeStroops ? { feeStroops: tx.feeStroops } : {}),
        };
        queue.markSettled(batchItems, batch);
        result.batches.push(batch);
        result.settled += batchItems.length;
        log(`settled ${batchItems.length} proof(s) in tx ${tx.hash}`);
      } catch (err) {
        // redeem_batch is atomic: one bad item fails the whole batch. Find
        // the bad item(s) by simulating singles, drop them, retry the rest.
        log(`settle batch failed (${err instanceof Error ? err.message : err}); isolating bad item`);
        let droppedAny = false;
        for (let i = 0; i < batchItems.length; i++) {
          const simError = await chain.simulateRedeem([redeemItems[i]!]);
          if (simError) {
            queue.markDropped(batchItems[i]!, simError);
            result.dropped.push({ nullifierHash: batchItems[i]!.nullifierHash, reason: simError });
            droppedAny = true;
          }
        }
        if (!droppedAny) {
          // Every item simulates fine but submission failed (RPC/fee/race):
          // leave them pending and surface the error to the caller.
          throw err;
        }
      }
    }
    result.waiting = queue.pending().length;
    return result;
  }

  // Single-flight: boot settle, threshold, sweep and the manual endpoint
  // all join the same in-flight settlement instead of racing to submit
  // the same batch twice.
  let settling: Promise<SettleResult> | null = null;
  function settleNow(): Promise<SettleResult> {
    if (!settling) {
      settling = settleQueue().finally(() => {
        settling = null;
      });
    }
    return settling;
  }
  function settleSoon(): void {
    void settleNow().catch((err) => {
      log(`auto-settle failed: ${err instanceof Error ? err.message : err}`);
    });
  }

  // Boot settle: proofs a previous process honoured but never settled.
  // Their nullifiers were already reserved when the queue loaded
  // (ProofQueue constructor); settle them before serving new paid
  // requests so they are spent on-chain first. Starts immediately —
  // health/stats/unpaid challenges are not blocked, only paid requests
  // wait (bounded, see handler). Failure keeps the proofs queued for
  // the interval sweep and is logged with its reason, never dropped.
  const restoredWaiting = queue.pending().length;
  let bootSettling = false;
  let bootSettled: Promise<BootSettleResult>;
  if (opts.bootSettle !== false && restoredWaiting > 0) {
    bootSettling = true;
    log(
      `boot: ${restoredWaiting} restored proof(s) pending settlement; ` +
        `nullifiers reserved, settling before serving paid requests`,
    );
    bootSettled = settleNow()
      .then((result): BootSettleResult => {
        log(
          `boot settle done: settled ${result.settled}, dropped ${result.dropped.length}` +
            (result.dropped.length
              ? ` (${result.dropped.map((d) => d.reason).join("; ")})`
              : "") +
            `, ${result.waiting} still waiting`,
        );
        return { restored: restoredWaiting, ...result };
      })
      .catch((err): BootSettleResult => {
        const reason = err instanceof Error ? err.message : String(err);
        const waiting = queue.pending().length;
        log(
          `boot settle FAILED: ${reason}; ${waiting} proof(s) remain queued ` +
            `for the interval sweep / manual settle (not dropped)`,
        );
        return { restored: restoredWaiting, settled: 0, dropped: [], waiting, error: reason };
      })
      .finally(() => {
        bootSettling = false;
      });
  } else {
    if (restoredWaiting > 0)
      log(`boot: ${restoredWaiting} restored proof(s) pending; bootSettle disabled, sweep will settle`);
    bootSettled = Promise.resolve({
      restored: restoredWaiting,
      settled: 0,
      dropped: [],
      waiting: restoredWaiting,
    });
  }

  let timer: NodeJS.Timeout | undefined;
  if (opts.settleIntervalMs && opts.settleIntervalMs > 0) {
    timer = setInterval(() => {
      if (queue.pending().length > 0) settleSoon();
    }, opts.settleIntervalMs);
    timer.unref();
  }

  function stats(): ShadowPassStats {
    const waiting = queue.pending().length;
    const earned = queue.earnedSettledStroops();
    return {
      payTo: opts.payTo,
      pool: opts.pool,
      network,
      denominationStroops: denomination.toString(),
      requests: queue.state.counters.requests,
      validProofs: queue.state.counters.validProofs,
      reusedBlocked: queue.state.counters.reusedBlocked,
      waiting,
      waitingStroops: (denomination * BigInt(waiting)).toString(),
      earnedSettledStroops: earned.toString(),
      earnedSettled: stroopsToDecimal(earned, decimals),
      batches: queue.state.batches.length,
      lastVerifyMs: queue.state.counters.lastVerifyMs,
      settling: settling !== null,
      bootSettling,
      payer: "unknown",
    };
  }

  const router = express.Router();
  router.options("/__shadowpass/*", (req, res) => {
    cors(res, req, opts.corsOrigin);
    res.status(204).end();
  });
  router.get("/__shadowpass/stats", (req, res) => {
    cors(res, req, opts.corsOrigin);
    res.json(stats());
  });
  router.get("/__shadowpass/batches", (req, res) => {
    cors(res, req, opts.corsOrigin);
    res.json({ batches: queue.state.batches });
  });
  if (opts.settleEndpoint !== false) {
    router.post("/__shadowpass/settle", async (req, res) => {
      cors(res, req, opts.corsOrigin);
      try {
        const result = await settleNow();
        res.json({ ...result, stats: stats() });
      } catch (err) {
        if (err instanceof RpcUnavailableError || isRpcTransportError(err))
          res.setHeader("Retry-After", "5");
        res.status(502).json({
          error: "settlement_failed",
          message: err instanceof Error ? err.message : String(err),
          stats: stats(),
        });
      }
    });
  }

  const handler = (async (req: Request, res: Response, next: NextFunction) => {
    try {
      await initPoseidon();
      queue.countRequest();
      const rawBody = await readRawBody(req);
      (req as Request & { rawBody?: Buffer }).rawBody = rawBody;
      // Express/router layers may leave req.body = {} when no parser ran;
      // treat an empty object as unparsed too, else validateRequest and
      // handlers see no body at all.
      const bodyUnparsed =
        req.body === undefined ||
        req.body === null ||
        (typeof req.body === "object" && Object.keys(req.body).length === 0);
      if (rawBody.length > 0 && bodyUnparsed) {
        try {
          req.body = JSON.parse(rawBody.toString("utf8"));
        } catch {
          req.body = undefined;
        }
      }

      if (opts.validateRequest) {
        const invalid = await opts.validateRequest(req);
        if (invalid) {
          const v = typeof invalid === "string" ? { error: invalid } : invalid;
          cors(res, req, opts.corsOrigin);
          return res.status(v.status ?? 400).json({
            error: v.error,
            ...(v.message ? { message: v.message } : {}),
          });
        }
      }

      const paymentHeader = req.get("payment-signature") ?? req.get("x-payment");
      if (!paymentHeader) return send402(req, res, "payment_required");

      // Paid request during the boot settle of restored proofs: wait for
      // that first attempt (bounded) so restored nullifiers are spent
      // on-chain before new tickets are accepted. The ticket is not
      // reserved yet, so on timeout the client can retry the exact same
      // proof after the hint — nothing is consumed by a 503.
      if (bootSettling) {
        const timeoutMs = opts.bootSettleTimeoutMs ?? 30_000;
        const done = await Promise.race([
          bootSettled.then(() => true),
          new Promise<boolean>((resolve) => {
            const t = setTimeout(() => resolve(false), timeoutMs);
            t.unref();
          }),
        ]);
        if (!done) {
          cors(res, req, opts.corsOrigin);
          res.setHeader("Retry-After", "5");
          return res.status(503).json({
            error: "settling_restored_proofs",
            message:
              "merchant restarted with unsettled proofs and is settling them first; retry the same proof shortly",
            retryAfterSeconds: 5,
          });
        }
      }

      let payload: ShadowPassPayload;
      let accepted: PaymentRequirements | undefined;
      try {
        const decoded = base64DecodeJson<PaymentPayload & { scheme?: string }>(paymentHeader);
        payload = decoded.payload;
        accepted = decoded.accepted;
        if (!payload?.proof || !payload.root || !payload.nullifierHash || !payload.requestHash)
          throw new Error("missing fields");
      } catch {
        return send402(req, res, "malformed_payment");
      }
      if (
        accepted &&
        (accepted.scheme !== "shadow-pass" ||
          accepted.network !== network ||
          accepted.payTo !== opts.payTo ||
          (accepted.extra?.pool !== undefined && accepted.extra.pool !== opts.pool) ||
          (accepted.amount !== undefined && accepted.amount !== denomination.toString()))
      ) {
        return send402(req, res, "payment_terms_mismatch");
      }

      const rootHex = payload.root.replace(/^0x/, "").toLowerCase();
      const nullifierHex = payload.nullifierHash.replace(/^0x/, "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(rootHex) || !/^[0-9a-f]{64}$/.test(nullifierHex))
        return send402(req, res, "malformed_payment");

      // Recompute both hashes from reality: the actual request and payTo.
      const path = req.originalUrl;
      const expectedRequestHash = requestHash(req.method, path, new Uint8Array(rawBody));
      if (be32(expectedRequestHash) !== payload.requestHash.replace(/^0x/, "").toLowerCase())
        return send402(req, res, "request_hash_mismatch");
      const expectedMerchantHash = merchantHash(opts.payTo);

      // Reserve before any await so concurrent replays cannot both pass.
      if (!queue.reserve(nullifierHex)) {
        queue.countReusedBlocked();
        return send402(req, res, "nullifier_reused");
      }
      try {
        // Proof verification (CPU) runs in parallel with the two RPC
        // checks instead of after them.
        const publicSignals = [
          fromBe32(rootHex).toString(),
          fromBe32(nullifierHex).toString(),
          expectedMerchantHash.toString(),
          expectedRequestHash.toString(),
        ];
        const verifyStarted = Date.now();
        const verifyPromise = snarkjs.groth16
          .verify(vk, publicSignals, payload.proof as never)
          .then((ok) => ({ ok, verifyMs: Date.now() - verifyStarted }));
        const [knownRoot, spentOnChain, verified] = await Promise.all([
          chain.isKnownRoot(rootHex),
          chain.isSpent(nullifierHex),
          verifyPromise,
        ]);
        if (spentOnChain) {
          queue.release(nullifierHex);
          queue.countReusedBlocked();
          return send402(req, res, "nullifier_reused");
        }
        if (!knownRoot) {
          queue.release(nullifierHex);
          return send402(req, res, "unknown_root");
        }

        const { ok, verifyMs } = verified;
        if (!ok) {
          queue.release(nullifierHex);
          return send402(req, res, "invalid_proof");
        }

        const item: QueuedProof = {
          id: `q_${Date.now().toString(36)}_${(queueId++).toString(36)}`,
          nullifierHash: nullifierHex,
          root: rootHex,
          requestHash: be32(expectedRequestHash),
          proof: encodeProof(payload.proof),
          proofHash: proofHashOf(payload.proof),
          merchant: opts.payTo,
          amountStroops: denomination.toString(),
          receivedAt: new Date().toISOString(),
          status: "pending",
        };
        // Persist before serving: a crash after the response must not lose
        // a proof the merchant already honoured.
        queue.enqueue(item);
        queue.countValidProof(verifyMs);

        cors(res, req, opts.corsOrigin);
        res.setHeader(
          "PAYMENT-RESPONSE",
          base64EncodeJson({
            ticketAccepted: true,
            settlement: "pending",
            proofHash: item.proofHash,
            nullifierHash: "0x" + nullifierHex,
            network,
            amount: denomination.toString(),
          }),
        );
        (req as Request & { shadowPass?: unknown }).shadowPass = {
          proofHash: item.proofHash,
          nullifierHash: nullifierHex,
          verifyMs,
        };
        if (opts.settleThreshold && queue.pending().length >= opts.settleThreshold) settleSoon();
        return next();
      } catch (err) {
        queue.release(nullifierHex);
        throw err;
      }
    } catch (err) {
      // JSON, never Express's HTML error page (finding #48: oversized
      // body returned 500 text/html). No ticket is consumed on either
      // path: the body is read before any proof is reserved/queued.
      cors(res, req, opts.corsOrigin);
      if (err instanceof BodyTooLargeError)
        return res.status(413).json({
          error: "request_body_too_large",
          maxBytes: MAX_BODY_BYTES,
        });
      if (err instanceof RpcUnavailableError || isRpcTransportError(err)) {
        // Upstream RPC failure (stress #32): retryable, and the ticket
        // is NOT burned — the nullifier reservation was released above
        // and nothing was queued, so the client can retry the exact
        // same proof once RPC recovers.
        log(`paid-route RPC unavailable: ${err instanceof Error ? err.message : String(err)}`);
        res.setHeader("Retry-After", "5");
        return res.status(503).json({
          error: "rpc_unavailable",
          message:
            "merchant cannot reach Stellar RPC to check the proof right now; " +
            "your ticket was not consumed — retry the same payment shortly",
          retryAfterSeconds: 5,
        });
      }
      log(`paid-route error: ${err instanceof Error ? err.message : String(err)}`);
      return res.status(500).json({ error: "internal_error" });
    }
  }) as unknown as ShadowPassHandler;

  handler.router = router;
  handler.warmUp = async (): Promise<number> => {
    const t0 = Date.now();
    await initPoseidon();
    // Exercise the pairing path once with VK points as a dummy proof
    // (verifies false, as it should) so ffjavascript/snarkjs are hot
    // before the first real payment arrives.
    const dummy = {
      pi_a: vk.vk_alpha_1,
      pi_b: vk.vk_beta_2,
      pi_c: vk.vk_delta_2,
      protocol: "groth16",
      curve: "bn128",
    };
    const signals = Array.from({ length: vk.IC.length - 1 }, () => "0");
    await snarkjs.groth16.verify(vk, signals, dummy as never).catch(() => false);
    return Date.now() - t0;
  };
  handler.stats = stats;
  handler.batches = () => queue.state.batches;
  handler.settleNow = settleNow;
  handler.bootSettled = bootSettled;
  handler.close = () => {
    if (timer) clearInterval(timer);
  };
  return handler;
}
