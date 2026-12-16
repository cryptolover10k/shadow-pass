/**
 * Groth16 proving for the `ticket_spend` circuit via snarkjs.
 * `wasm`/`zkey` are file paths in Node and URLs in the browser; both are
 * public proving parameters (committed under `circuits/artifacts/`).
 * Measured proving time in Node at depth 20: ~2.2-2.8s.
 */
import * as snarkjs from "snarkjs";
import {
  be32,
  merchantHash,
  nullifierHashOf,
  proofHashOf,
  requestHash,
  type SnarkProof,
} from "./encoding.js";
import type { MerkleTree } from "./merkle.js";
import type { Ticket } from "./tickets.js";
import type { ShadowPassPayload } from "./x402.js";

export interface ProverConfig {
  wasm: string;
  zkey: string;
}

export interface ProveRequest {
  method: string;
  /** Path including query string, exactly as it will be sent. */
  path: string;
  body: Uint8Array | string;
}

export interface ProveResult {
  payload: ShadowPassPayload;
  proofHash: string;
  root: string;
  nullifierHash: string;
  requestHash: string;
  merchantHash: string;
  proveMs: number;
}

/** Anything that can turn a ticket + request into a payment payload. */
export interface Prover {
  prove(ticket: Ticket, merchant: string, request: ProveRequest, tree: MerkleTree): Promise<ProveResult>;
}

export class SnarkjsProver implements Prover {
  constructor(private readonly config: ProverConfig) {}

  async prove(
    ticket: Ticket,
    merchant: string,
    request: ProveRequest,
    tree: MerkleTree,
  ): Promise<ProveResult> {
    if (ticket.leafIndex === undefined)
      throw new Error(`ticket ${ticket.id} has no leaf index (deposit not confirmed?)`);
    const { pathElements, pathIndices, root } = tree.path(ticket.leafIndex);
    const k = BigInt(ticket.k);
    const nullifier = nullifierHashOf(k);
    const mHash = merchantHash(merchant);
    const rHash = requestHash(request.method, request.path, request.body);
    const input = {
      root: root.toString(),
      nullifierHash: nullifier.toString(),
      merchantHash: mHash.toString(),
      requestHash: rHash.toString(),
      k: ticket.k,
      s: ticket.s,
      pathElements: pathElements.map(String),
      pathIndices,
    };
    const t0 = Date.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input,
      this.config.wasm,
      this.config.zkey,
    );
    const proveMs = Date.now() - t0;
    // Public signal order is circuit declaration order:
    // [root, nullifierHash, merchantHash, requestHash]. Guard against drift.
    const expected = [root, nullifier, mHash, rHash].map(String);
    if (publicSignals.join(",") !== expected.join(","))
      throw new Error("proof public signals do not match expected public inputs");
    const snarkProof = proof as SnarkProof;
    const payload: ShadowPassPayload = {
      proof: snarkProof,
      root: "0x" + be32(root),
      nullifierHash: "0x" + be32(nullifier),
      requestHash: "0x" + be32(rHash),
    };
    return {
      payload,
      proofHash: proofHashOf(snarkProof),
      root: be32(root),
      nullifierHash: be32(nullifier),
      requestHash: be32(rHash),
      merchantHash: be32(mHash),
      proveMs,
    };
  }
}
