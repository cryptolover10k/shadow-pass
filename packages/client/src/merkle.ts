/**
 * Incremental Poseidon Merkle tree, matching `contracts/pool` exactly:
 *   leaf level zero = 0; zeros[i+1] = Poseidon(zeros[i], zeros[i]);
 *   internal node = Poseidon(left, right); depth 20 (~1M tickets).
 * The contract maintains a frontier incrementally; this client tree keeps
 * all leaves (synced from deposit events) and recomputes levels.
 * Shared root vectors: `test-vectors/merkle.json`.
 */
import { poseidon2 } from "./encoding.js";

export interface MerklePath {
  pathElements: bigint[];
  pathIndices: number[];
  root: bigint;
}

export class MerkleTree {
  readonly depth: number;
  readonly leaves: bigint[];
  readonly zeros: bigint[];
  private levels: bigint[][] | null = null;

  constructor(depth = 20, leaves: bigint[] = []) {
    this.depth = depth;
    this.leaves = leaves.map(BigInt);
    this.zeros = [0n];
    for (let i = 0; i < depth; i++) this.zeros.push(poseidon2(this.zeros[i]!, this.zeros[i]!));
  }

  get size(): number {
    return this.leaves.length;
  }

  insert(leaf: bigint): number {
    this.leaves.push(BigInt(leaf));
    this.levels = null;
    return this.leaves.length - 1;
  }

  insertMany(leaves: bigint[]): void {
    for (const l of leaves) this.leaves.push(BigInt(l));
    this.levels = null;
  }

  private build(): bigint[][] {
    if (this.levels) return this.levels;
    const levels: bigint[][] = [this.leaves.slice()];
    for (let d = 0; d < this.depth; d++) {
      const cur = levels[d]!;
      const next: bigint[] = [];
      for (let i = 0; i < cur.length; i += 2) {
        const left = cur[i]!;
        const right = i + 1 < cur.length ? cur[i + 1]! : this.zeros[d]!;
        next.push(poseidon2(left, right));
      }
      if (next.length === 0) next.push(this.zeros[d + 1]!);
      levels.push(next);
    }
    this.levels = levels;
    return levels;
  }

  root(): bigint {
    const levels = this.build();
    return levels[this.depth]![0] ?? this.zeros[this.depth]!;
  }

  /** Merkle path for leaf `index`. */
  path(index: number): MerklePath {
    if (index < 0 || index >= this.leaves.length)
      throw new Error(`leaf index ${index} out of range (size ${this.leaves.length})`);
    const levels = this.build();
    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];
    let idx = index;
    for (let d = 0; d < this.depth; d++) {
      const sibling = idx ^ 1;
      pathElements.push(levels[d]![sibling] ?? this.zeros[d]!);
      pathIndices.push(idx & 1);
      idx >>= 1;
    }
    return { pathElements, pathIndices, root: this.root() };
  }
}
