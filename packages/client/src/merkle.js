// Incremental Poseidon Merkle tree, matching contracts/pool exactly:
//   leaf level zero = 0; zeros[i+1] = Poseidon(zeros[i], zeros[i]);
//   internal node = Poseidon(left, right); depth 20 (~1M tickets).
// The contract maintains filled_subtrees incrementally; this client tree
// keeps all leaves (synced from deposit events) and recomputes levels.
// Shared root vectors: test-vectors/merkle.json.
import { poseidon2 } from "./crypto.js";

export class MerkleTree {
  constructor(depth = 20, leaves = []) {
    this.depth = depth;
    this.leaves = leaves.map(BigInt);
    this.zeros = [0n];
    for (let i = 0; i < depth; i++) this.zeros.push(poseidon2(this.zeros[i], this.zeros[i]));
    this._levels = null;
  }

  get size() {
    return this.leaves.length;
  }

  insert(leaf) {
    this.leaves.push(BigInt(leaf));
    this._levels = null;
    return this.leaves.length - 1;
  }

  insertMany(leaves) {
    for (const l of leaves) this.leaves.push(BigInt(l));
    this._levels = null;
  }

  _build() {
    if (this._levels) return this._levels;
    const levels = [this.leaves.slice()];
    for (let d = 0; d < this.depth; d++) {
      const cur = levels[d];
      const next = [];
      for (let i = 0; i < cur.length; i += 2) {
        const left = cur[i];
        const right = i + 1 < cur.length ? cur[i + 1] : this.zeros[d];
        next.push(poseidon2(left, right));
      }
      if (next.length === 0) next.push(this.zeros[d + 1]);
      levels.push(next);
    }
    this._levels = levels;
    return levels;
  }

  root() {
    const levels = this._build();
    return levels[this.depth][0] ?? this.zeros[this.depth];
  }

  /** Merkle path for leaf `index`: { pathElements, pathIndices, root }. */
  path(index) {
    if (index < 0 || index >= this.leaves.length)
      throw new Error(`leaf index ${index} out of range (size ${this.leaves.length})`);
    const levels = this._build();
    const pathElements = [];
    const pathIndices = [];
    let idx = index;
    for (let d = 0; d < this.depth; d++) {
      const sibling = idx ^ 1;
      pathElements.push(levels[d][sibling] ?? this.zeros[d]);
      pathIndices.push(idx & 1);
      idx >>= 1;
    }
    return { pathElements, pathIndices, root: this.root() };
  }
}
