/**
 * Node-only helpers for `@shadowpass/client`: file ticket store and keypair
 * signer. Kept out of the core entry so browser bundles stay clean.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { TreeSyncError } from "./errors.js";
import type { TransactionSigner } from "./pool.js";
import { parseLeafSnapshot, type LeafSnapshot } from "./snapshot.js";
import { emptyState, type TicketStore, type TicketStoreState } from "./tickets.js";

/**
 * JSON file ticket store. Writes are atomic (tmp file + rename) and the file
 * is mode 600: it contains ticket secrets, which are bearer cash.
 */
export class FileTicketStore implements TicketStore {
  constructor(
    private readonly path: string,
    private readonly pool: string,
  ) {}

  async load(): Promise<TicketStoreState> {
    if (!existsSync(this.path)) return emptyState(this.pool);
    const parsed = JSON.parse(readFileSync(this.path, "utf8")) as TicketStoreState;
    if (parsed.version !== 1 || !Array.isArray(parsed.tickets))
      throw new Error(`ticket store at ${this.path} is malformed`);
    parsed.spends ??= [];
    parsed.leaves ??= [];
    return parsed;
  }

  async save(state: TicketStoreState): Promise<void> {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 1) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
    chmodSync(this.path, 0o600);
  }
}

/** Signer backed by a Stellar keypair held in this process (agents, servers). */
export class KeypairSigner implements TransactionSigner {
  constructor(readonly keypair: Keypair) {}

  static fromSecret(secret: string): KeypairSigner {
    return new KeypairSigner(Keypair.fromSecret(secret));
  }

  publicKey(): string {
    return this.keypair.publicKey();
  }

  async signTransaction(
    xdr: string,
    opts: { networkPassphrase: string; address: string },
  ): Promise<string> {
    if (opts.address !== this.publicKey())
      throw new Error(`signer key ${this.publicKey()} cannot sign for ${opts.address}`);
    const tx = TransactionBuilder.fromXDR(xdr, opts.networkPassphrase);
    tx.sign(this.keypair);
    return tx.toXDR();
  }
}


/** Walk up from `start` to the repo root (the dir holding deployments/testnet.json). */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = resolve(start);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "deployments", "testnet.json"))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(start);
}

/**
 * Load a testnet keypair from a gitignored env file (`VAR=S...`), creating
 * and friendbot-funding one on first run. Testnet/dev only: the secret is
 * written mode 600 and never logged. Returns the keypair and whether it was
 * newly created.
 */
export async function ensureTestnetKeypair(
  envFile: string,
  envVar: string,
): Promise<{ keypair: Keypair; created: boolean }> {
  if (existsSync(envFile)) {
    const text = readFileSync(envFile, "utf8");
    const match = text.match(new RegExp(`^${envVar}=(\\S+)`, "m"));
    if (match) return { keypair: Keypair.fromSecret(match[1]!), created: false };
  }
  const keypair = Keypair.random();
  mkdirSync(dirname(envFile), { recursive: true });
  writeFileSync(envFile, `${envVar}=${keypair.secret()}\n`, { mode: 0o600 });
  chmodSync(envFile, 0o600);
  const res = await fetch(`https://friendbot.stellar.org/?addr=${keypair.publicKey()}`);
  if (!res.ok && res.status !== 400)
    throw new Error(`friendbot funding failed: HTTP ${res.status}`);
  return { keypair, created: true };
}

/**
 * Leaf-snapshot loader reading a local JSON file (Node). Returns null when
 * the file does not exist (no snapshot published), mirroring the HTTP 404
 * behaviour of `snapshotUrlLoader`; a malformed file throws TreeSyncError.
 * The snapshot is still root-verified against the contract by syncTree.
 */
export function fileSnapshotLoader(
  path: string,
  poolId: string,
): () => Promise<LeafSnapshot | null> {
  return async () => {
    if (!existsSync(path)) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw new TreeSyncError(`leaf snapshot at ${path} is not valid JSON`);
    }
    return parseLeafSnapshot(raw, poolId);
  };
}
