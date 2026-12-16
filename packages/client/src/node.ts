/**
 * Node-only helpers for `@shadowpass/client`: file ticket store and keypair
 * signer. Kept out of the core entry so browser bundles stay clean.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { TransactionSigner } from "./pool.js";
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
