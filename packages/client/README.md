# @shadowpass/client (in progress)

Phase 2 landed the shared core the client SDK will wrap:

- `src/crypto.js` — Poseidon, field encoding spec (merchantHash /
  requestHash), ticket commitment/nullifier, Soroban proof/VK encoding
- `src/merkle.js` — Poseidon Merkle tree matching the pool contract
  (root vectors in `test-vectors/merkle.json`)

Phase 3 adds ticket storage, tree sync from deposit events, proving, and
the `fetch` wrapper that pays `shadow-pass` 402s automatically.
