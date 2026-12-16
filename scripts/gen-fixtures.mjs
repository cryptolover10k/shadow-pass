// Deterministic TEST fixtures + shared vectors. All ticket secrets here are
// fixed test values (k=1000+i, s=2000+i), never real tickets.
// Writes:
//   test-vectors/encoding.json   merchantHash/requestHash vectors (JS==Rust)
//   test-vectors/merkle.json     roots after N leaves (JS tree == contract)
//   contracts/pool/tests/fixtures.json  VK + real proofs for cargo tests
import * as snarkjs from "snarkjs";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { writeFileSync, mkdirSync } from "node:fs";
import {
  initPoseidon, be32, merchantHash, requestHash, commitmentOf, nullifierHashOf, encodeProof,
} from "../packages/client/src/crypto.js";
import { MerkleTree } from "../packages/client/src/merkle.js";

await initPoseidon();
const vkSoroban = JSON.parse(
  await import("node:fs").then((fs) => fs.readFileSync("circuits/artifacts/vk.soroban.json", "utf8")),
);
const vk = JSON.parse(
  await import("node:fs").then((fs) => fs.readFileSync("circuits/artifacts/verification_key.json", "utf8")),
);

// Deterministic test accounts (seed bytes 0x01.., clearly test-only).
const testKeypair = (byte) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, byte));
// Pool-test accounts are contract (C...) addresses: SAC balances for them
// need no trustline/account entry in the unit-test ledger. Encoding
// vectors below also cover G... addresses (real merchants on testnet).
const merchantA = StrKey.encodeContract(Buffer.alloc(32, 0xa1));
const merchantB = StrKey.encodeContract(Buffer.alloc(32, 0xb2));
const user = StrKey.encodeContract(Buffer.alloc(32, 0xc3));

// --- encoding vectors ---
const requests = [
  { method: "POST", path: "/ask", body: '{"q":"Can I take ibuprofen with my blood pressure medication?"}' },
  { method: "GET", path: "/quote?symbol=XLM", body: "" },
  { method: "post", path: "/ask", body: '{"q":"What helps with anxiety at night?"}' },
];
const encoding = {
  note: "Deterministic test values. Spec: packages/client/src/crypto.js + contracts/pool/src/encoding.rs",
  merchantHash: [merchantA, merchantB, testKeypair(0xa1).publicKey(), testKeypair(0xb2).publicKey()].map((address) => ({
    address,
    merchantHash: merchantHash(address).toString(),
    merchantHashHex: be32(merchantHash(address)),
  })),
  requestHash: requests.map((r) => ({
    ...r,
    requestHash: requestHash(r.method, r.path, r.body).toString(),
    requestHashHex: be32(requestHash(r.method, r.path, r.body)),
  })),
};
writeFileSync("test-vectors/encoding.json", JSON.stringify(encoding, null, 1));

// --- merkle vectors + tickets ---
const N = 8;
const tickets = Array.from({ length: N }, (_, i) => {
  const k = BigInt(1000 + i), s = BigInt(2000 + i);
  return { k, s, commitment: commitmentOf(k, s), nullifierHash: nullifierHashOf(k) };
});
const tree = new MerkleTree(20);
const rootsAfter = { 0: be32(tree.root()) };
tickets.forEach((t, i) => {
  tree.insert(t.commitment);
  if ([1, 2, 3, 5, 8].includes(i + 1)) rootsAfter[i + 1] = be32(tree.root());
});
writeFileSync(
  "test-vectors/merkle.json",
  JSON.stringify(
    {
      note: "Deterministic test tickets k=1000+i, s=2000+i. Depth 20, zero leaf = 0.",
      depth: 20,
      commitments: tickets.map((t) => be32(t.commitment)),
      rootsAfterLeaves: rootsAfter,
    },
    null, 1,
  ),
);

// --- real proofs against the 8-leaf root ---
async function proveTicket(i, merchant, req) {
  const t = tickets[i];
  const { pathElements, pathIndices, root } = tree.path(i);
  const input = {
    root: root.toString(),
    nullifierHash: t.nullifierHash.toString(),
    merchantHash: merchantHash(merchant).toString(),
    requestHash: requestHash(req.method, req.path, req.body).toString(),
    k: t.k.toString(),
    s: t.s.toString(),
    pathElements: pathElements.map(String),
    pathIndices,
  };
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    input, "circuits/artifacts/ticket_spend.wasm", "circuits/artifacts/ticket_spend.zkey",
  );
  const ok = await snarkjs.groth16.verify(vk, publicSignals, proof);
  console.log(`proof ticket${i} merchant=${merchant.slice(0, 4)}.. verify=${ok} ${Date.now() - t0}ms`);
  if (!ok) throw new Error("fixture proof failed off-chain verify");
  return {
    ticketIndex: i,
    merchant,
    request: req,
    proof: encodeProof(proof),
    root: be32(root),
    nullifierHash: be32(t.nullifierHash),
    requestHash: be32(BigInt(input.requestHash)),
    merchantHash: be32(BigInt(input.merchantHash)),
  };
}

const proofs = {
  p0: await proveTicket(0, merchantA, requests[0]),
  p1: await proveTicket(1, merchantA, requests[1]),
  p2: await proveTicket(2, merchantA, requests[2]),
  p3merchantB: await proveTicket(3, merchantB, requests[0]),
};

mkdirSync("contracts/pool/tests", { recursive: true });
writeFileSync(
  "contracts/pool/tests/fixtures.json",
  JSON.stringify(
    {
      note: "Deterministic TEST fixtures (k=1000+i, s=2000+i). Not real tickets.",
      denomination: 100000,
      depth: 20,
      vk: vkSoroban,
      accounts: { merchantA, merchantB, user },
      commitments: tickets.map((t) => be32(t.commitment)),
      rootsAfterLeaves: rootsAfter,
      encoding,
      proofs,
    },
    null, 1,
  ),
);
console.log("wrote test-vectors/{encoding,merkle}.json contracts/pool/tests/fixtures.json");
process.exit(0);
