/**
 * Stellar/Soroban access to the ShadowPass pool contract.
 *
 * Signing is abstracted behind `TransactionSigner` so the same client works
 * with a Node keypair today (`KeypairSigner` in `@shadowpass/client/node`)
 * and a browser wallet (Freighter-style `signTransaction(xdr, opts)`) in the
 * web app. The signer only ever signs deposit transactions — spending a
 * ticket needs no wallet signature at all, which is the point.
 */
import {
  Address,
  BASE_FEE,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { bytesToHex, hexToBytes, type EncodedProof } from "./encoding.js";
import {
  AccountNotFoundError,
  InsufficientBalanceError,
  RpcUnavailableError,
  ShadowPassError,
  TreeSyncError,
  isRpcTransportError,
} from "./errors.js";

/** Native XLM SAC on Stellar testnet (the current pool's token). */
export const NATIVE_XLM_SAC_TESTNET =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export interface TransactionSigner {
  publicKey(): string;
  /** Sign a transaction XDR, return the signed XDR. Freighter-compatible shape. */
  signTransaction(
    xdr: string,
    opts: { networkPassphrase: string; address: string },
  ): Promise<string>;
}

export interface PoolConfig {
  admin: string;
  token: string;
  denomination: bigint;
  depth: number;
}

export interface PoolStats {
  nextLeafIndex: number;
  totalDeposits: number;
  totalRedeemed: number;
  latestRoot: string; // hex, no 0x
}

export interface RedeemItem {
  proof: EncodedProof;
  root: string; // hex
  nullifierHash: string; // hex
  requestHash: string; // hex
}

export interface TxResult {
  hash: string;
  ledger: number;
  feeCharged?: string;
  instructions?: number;
  returnValue: unknown;
}

/** Pool contract error codes (contracts/pool/src/lib.rs `Error` enum). */
export const POOL_ERRORS: Record<number, string> = {
  1: "NotInitialized",
  2: "InvalidDenomination",
  3: "InvalidDepth",
  4: "InvalidVerificationKey",
  5: "EmptyDeposit",
  6: "DepositTooLarge",
  7: "CommitmentOutOfField",
  8: "TreeFull",
  9: "EmptyBatch",
  10: "BatchTooLarge",
  11: "UnknownRoot",
  12: "NullifierAlreadySpent",
  13: "DuplicateNullifierInBatch",
  14: "InvalidProof",
  15: "PublicInputOutOfField",
  16: "UnsupportedMerchantAddress",
  17: "AmountOverflow",
};

export class PoolCallError extends ShadowPassError {
  readonly contractError?: string;
  constructor(method: string, detail: string) {
    const m = detail.match(/Error\(Contract, #(\d+)\)/);
    const name = m ? POOL_ERRORS[Number(m[1])] : undefined;
    super(
      "pool_call_failed",
      `pool.${method} failed${name ? `: ${name} (#${m![1]})` : `: ${detail.slice(0, 300)}`}`,
    );
    if (name) this.contractError = name;
  }
}

export interface PoolClientOptions {
  poolId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  /**
   * Existing on-chain account used as the source for read-only simulations.
   * Defaults to the signer's key when one is supplied per-call; view methods
   * accept an explicit source. Any funded testnet account works — simulation
   * does not spend its funds or sequence on-chain.
   */
  simulationSource?: string;
}

const scAddress = (a: string) => new Address(a).toScVal();
const scBytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hexToBytes(hex)));
const scVec = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
const scStruct = (obj: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(obj)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: obj[k]! })),
  );
const scProof = (p: EncodedProof) => scStruct({ a: scBytes(p.a), b: scBytes(p.b), c: scBytes(p.c) });
const scRedeemItem = (it: RedeemItem) =>
  scStruct({
    proof: scProof(it.proof),
    root: scBytes(it.root),
    nullifier_hash: scBytes(it.nullifierHash),
    request_hash: scBytes(it.requestHash),
  });

export class PoolClient {
  readonly poolId: string;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  private readonly server: rpc.Server;
  private simulationSource?: string;

  constructor(opts: PoolClientOptions) {
    this.poolId = opts.poolId;
    this.rpcUrl = opts.rpcUrl ?? "https://soroban-testnet.stellar.org";
    this.networkPassphrase = opts.networkPassphrase ?? Networks.TESTNET;
    this.server = new rpc.Server(this.rpcUrl);
    if (opts.simulationSource) this.simulationSource = opts.simulationSource;
  }

  setSimulationSource(address: string): void {
    this.simulationSource = address;
  }

  /** Run an RPC call, mapping transport failures to RpcUnavailableError. */
  private async rpcCall<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (isRpcTransportError(err))
        throw new RpcUnavailableError(
          this.rpcUrl,
          `${what} failed (${err instanceof Error ? err.message : String(err)})`,
        );
      throw err;
    }
  }

  private async buildTx(source: string, method: string, args: xdr.ScVal[]) {
    let account;
    try {
      account = await this.server.getAccount(source);
    } catch (err) {
      // The SDK's getAccount reports BOTH a genuinely missing account
      // and a dead RPC endpoint as "Account not found" (stress #31).
      // Probe RPC health to tell them apart before naming the problem.
      if (err instanceof Error && /^Account not found/.test(err.message)) {
        try {
          await this.server.getHealth();
        } catch (probeErr) {
          if (isRpcTransportError(probeErr))
            throw new RpcUnavailableError(
              this.rpcUrl,
              `getAccount(${source}) failed and the RPC health probe also failed ` +
                `(${probeErr instanceof Error ? probeErr.message : String(probeErr)})`,
            );
          throw probeErr;
        }
        throw new AccountNotFoundError(source);
      }
      if (isRpcTransportError(err))
        throw new RpcUnavailableError(
          this.rpcUrl,
          `getAccount(${source}) failed (${err instanceof Error ? err.message : String(err)})`,
        );
      throw err;
    }
    const contract = new Contract(this.poolId);
    return new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(120)
      .build();
  }

  /** Read-only contract call via simulation. */
  async view<T = unknown>(method: string, args: xdr.ScVal[] = [], source?: string): Promise<T> {
    const src = source ?? this.simulationSource;
    if (!src)
      throw new ShadowPassError(
        "no_simulation_source",
        "pool view needs a simulation source account (set simulationSource or pass a signer)",
      );
    const tx = await this.buildTx(src, method, args);
    const sim = await this.rpcCall(`simulate ${method}`, () => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw new PoolCallError(method, sim.error);
    return (sim.result?.retval ? scValToNative(sim.result.retval) : null) as T;
  }

  /** Simulate, assemble, sign via the signer abstraction, submit, poll. */
  async invoke(
    signer: TransactionSigner,
    method: string,
    args: xdr.ScVal[],
  ): Promise<TxResult> {
    const source = signer.publicKey();
    const tx = await this.buildTx(source, method, args);
    const sim = await this.rpcCall(`simulate ${method}`, () => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw new PoolCallError(method, sim.error);
    const instructions = sim.transactionData
      ? Number(sim.transactionData.build().toXdrObject().resources.instructions)
      : undefined;
    const prepared = rpc.assembleTransaction(tx, sim).build();
    const signedXdr = await signer.signTransaction(prepared.toXDR(), {
      networkPassphrase: this.networkPassphrase,
      address: source,
    });
    const signed = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    const sent = await this.rpcCall(`send ${method}`, () => this.server.sendTransaction(signed));
    if (sent.status === "ERROR")
      throw new ShadowPassError("tx_send_failed", `send ${method} failed: ${JSON.stringify(sent.errorResult?.toXDR("base64") ?? sent)}`);
    let got = await this.rpcCall(`getTransaction ${method}`, () => this.server.getTransaction(sent.hash));
    for (let i = 0; i < 60 && got.status === "NOT_FOUND"; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      got = await this.rpcCall(`getTransaction ${method}`, () => this.server.getTransaction(sent.hash));
    }
    if (got.status !== "SUCCESS")
      throw new ShadowPassError(
        "tx_failed",
        `tx ${sent.hash} (${method}) status ${got.status}`,
      );
    const result: TxResult = {
      hash: sent.hash,
      ledger: got.ledger,
      returnValue: got.returnValue ? scValToNative(got.returnValue) : null,
    };
    const fee = (got as { resultXdr?: { toXdrObject?: () => { feeCharged?: unknown } } })
      .resultXdr?.toXdrObject?.().feeCharged;
    if (fee !== undefined) result.feeCharged = String(fee);
    if (instructions !== undefined) result.instructions = instructions;
    return result;
  }

  async config(source?: string): Promise<PoolConfig> {
    const raw = await this.view<Record<string, unknown>>("config", [], source);
    return {
      admin: String(raw.admin),
      token: String(raw.token),
      denomination: BigInt(raw.denomination as bigint),
      depth: Number(raw.depth),
    };
  }

  async stats(source?: string): Promise<PoolStats> {
    const raw = await this.view<Record<string, unknown>>("stats", [], source);
    return {
      nextLeafIndex: Number(raw.next_leaf_index),
      totalDeposits: Number(raw.total_deposits),
      totalRedeemed: Number(raw.total_redeemed),
      latestRoot: bytesToHex(new Uint8Array(raw.latest_root as Uint8Array)),
    };
  }

  async latestRoot(source?: string): Promise<string> {
    const raw = await this.view<Uint8Array>("latest_root", [], source);
    return bytesToHex(new Uint8Array(raw));
  }

  async isKnownRoot(rootHex: string, source?: string): Promise<boolean> {
    return this.view<boolean>("is_known_root", [scBytes(rootHex)], source);
  }

  async isSpent(nullifierHashHex: string, source?: string): Promise<boolean> {
    return this.view<boolean>("is_spent", [scBytes(nullifierHashHex)], source);
  }

  /**
   * Native XLM balance in stroops, or null when the account does not
   * exist on-chain. Transport failures throw RpcUnavailableError, so
   * "unfunded" and "RPC down" are never confused.
   */
  async nativeBalance(address: string): Promise<bigint | null> {
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({
        accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(address)),
      }),
    );
    const res = await this.rpcCall(`getLedgerEntries account ${address}`, () =>
      this.server.getLedgerEntries(key),
    );
    const entry = res.entries[0];
    if (!entry) return null;
    const obj = entry.val.toXdrObject() as { account?: { balance?: bigint } };
    return obj.account?.balance ?? null;
  }

  /** Deposit up to 32 commitments in one transaction (contract cap). */
  async deposit(signer: TransactionSigner, commitmentsHex: string[]): Promise<TxResult> {
    if (commitmentsHex.length === 0 || commitmentsHex.length > 32)
      throw new ShadowPassError(
        "deposit_chunk_size",
        `deposit chunk must be 1..32 commitments, got ${commitmentsHex.length}`,
      );
    try {
      return await this.invoke(signer, "deposit", [
        scAddress(signer.publicKey()),
        scVec(commitmentsHex.map(scBytes)),
      ]);
    } catch (err) {
      // Error #10 during a deposit is the token SAC's insufficient-
      // balance error, not the pool's BatchTooLarge (that is the
      // redeem cap; the deposit cap is DepositTooLarge #6 and the
      // chunk size is validated above). Mapping it through the pool
      // table told low-balance users "BatchTooLarge" (stress #34).
      if (err instanceof PoolCallError && err.contractError === "BatchTooLarge")
        throw new InsufficientBalanceError(
          `insufficient balance: wallet ${signer.publicKey()} cannot cover ` +
            `${commitmentsHex.length} ticket(s) plus fees/reserve ` +
            `(token contract rejected the transfer, SAC error #10)`,
        );
      throw err;
    }
  }

  /** Settle up to 3 proofs to `merchant` in one transaction (contract cap). */
  async redeemBatch(
    signer: TransactionSigner,
    merchant: string,
    items: RedeemItem[],
  ): Promise<TxResult> {
    if (items.length === 0 || items.length > 3)
      throw new ShadowPassError(
        "redeem_batch_size",
        `redeem_batch must be 1..3 items, got ${items.length}`,
      );
    return this.invoke(signer, "redeem_batch", [
      scAddress(merchant),
      scVec(items.map(scRedeemItem)),
    ]);
  }

  async health(): Promise<{ latestLedger: number; oldestLedger: number; retention: number }> {
    const h = await this.rpcCall("getHealth", () => this.server.getHealth());
    return {
      latestLedger: h.latestLedger,
      oldestLedger: h.oldestLedger,
      retention: h.ledgerRetentionWindow,
    };
  }

  /**
   * Fetch deposit leaves from pool events, in leaf order.
   *
   * RPC retention is finite (testnet Soroban RPC keeps ~120,960 ledgers,
   * about 7 days, at time of writing): deposits older than the window are
   * not returned by `getEvents`. Callers that already hold leaves
   * (`knownLeaves`, e.g. the persisted leaf cache) only need events from
   * `startLedger` onward; a cold client syncing a pool whose early deposits
   * aged out must be given the leaf list (or a start ledger inside the
   * window plus the leaves before it — normally the published leaf
   * snapshot, see snapshot.ts / scripts/snapshot-leaves.mjs). This method
   * throws `TreeSyncError` rather than silently returning a partial tree
   * when the requested start is outside the retention window; the client
   * SDK clamps its start into the window and lets its gap/root checks
   * decide whether the snapshot + events complete the tree.
   */
  async fetchDepositLeaves(opts: {
    startLedger?: number;
    /** Leaves already known; events at or below this count are skipped by index. */
    knownLeafCount?: number;
  } = {}): Promise<{ leaves: Map<number, string>; latestLedger: number; oldestLedger: number }> {
    const health = await this.health();
    let startLedger = opts.startLedger;
    if (startLedger === undefined) {
      // No hint: scan the whole retention window. Fine for a young pool;
      // long-lived clients should persist leaves + startLedger (the client
      // SDK does this in the ticket store).
      startLedger = health.oldestLedger;
    }
    if (startLedger < health.oldestLedger) {
      throw new TreeSyncError(
        `deposit events from ledger ${startLedger} are outside the RPC retention window ` +
          `(oldest available ${health.oldestLedger}, latest ${health.latestLedger}). ` +
          `Supply a cached/supplied leaf list for the aged-out deposits, or point at an RPC with longer retention.`,
      );
    }
    const leaves = new Map<number, string>();
    let cursor: string | undefined;
    for (let page = 0; page < 10_000; page++) {
      const req = cursor
        ? { cursor, filters: [{ type: "contract" as const, contractIds: [this.poolId] }], limit: 200 }
        : {
            startLedger,
            filters: [{ type: "contract" as const, contractIds: [this.poolId] }],
            limit: 200,
          };
      const res = await this.rpcCall("getEvents", () => this.server.getEvents(req));
      for (const ev of res.events) {
        const topic = ev.topic[0] ? scValToNative(ev.topic[0]) : null;
        if (topic !== "deposit") continue;
        const value = scValToNative(ev.value) as { commitment: Uint8Array; leaf_index: number };
        const idx = Number(value.leaf_index);
        if (opts.knownLeafCount !== undefined && idx < opts.knownLeafCount) continue;
        leaves.set(idx, bytesToHex(new Uint8Array(value.commitment)));
      }
      // Each getEvents call scans a bounded ledger range (~10k ledgers on
      // testnet RPC) and returns an advancing cursor even for empty pages.
      // Keep paging until the cursor stops moving (caught up to the tip).
      if (res.cursor === cursor) break;
      cursor = res.cursor;
    }
    return { leaves, latestLedger: health.latestLedger, oldestLedger: health.oldestLedger };
  }
}

export { nativeToScVal };

/** ScVal args for redeem_batch (exported for server-side simulation). */
export function redeemBatchArgs(merchant: string, items: RedeemItem[]): xdr.ScVal[] {
  return [scAddress(merchant), scVec(items.map(scRedeemItem))];
}
