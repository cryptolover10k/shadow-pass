import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MemoryTicketStore,
  MerkleTree,
  NoTicketsError,
  PaymentRejectedError,
  ShadowPassClient,
  UnknownRootError,
  base64DecodeJson,
  base64EncodeJson,
  be32,
  emptyState,
  initPoseidon,
  ticketFromSecrets,
  type PaymentPayload,
  type PaymentRequired,
  type Prover,
} from "../src/index.js";

const POOL = "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";
const MERCHANT = "GDWRTZPUOYQDVAFPN2UB4HAXFSKN6CIOF6GX4OBA2RG5JYE64CKXOW4O";

const challenge: PaymentRequired = {
  x402Version: 2,
  error: "payment_required",
  resource: { url: "http://merchant.test/ask" },
  accepts: [
    {
      scheme: "shadow-pass",
      network: "stellar:testnet",
      amount: "100000",
      asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      payTo: MERCHANT,
      maxTimeoutSeconds: 300,
      extra: { pool: POOL, denomination: "100000", depth: 20 },
    },
  ],
};

const stubProver: Prover = {
  async prove(ticket, merchant, request, tree) {
    return {
      payload: {
        proof: { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["5", "6", "1"] },
        root: "0x" + be32(tree.root()),
        nullifierHash: "0x" + ticket.nullifierHash,
        requestHash: "0x" + "11".repeat(32),
      },
      proofHash: "ab".repeat(32),
      root: be32(tree.root()),
      nullifierHash: ticket.nullifierHash,
      requestHash: "11".repeat(32),
      merchantHash: "22".repeat(32),
      proveMs: 1,
    };
  },
};

async function makeClient(fetchImpl: typeof fetch, withTicket = true) {
  await initPoseidon();
  const state = emptyState(POOL);
  const ticket = ticketFromSecrets(1000n, 2000n, 0);
  if (withTicket) state.tickets.push(ticket);
  state.leaves = [ticket.commitment];
  const client = new ShadowPassClient({
    poolId: POOL,
    store: new MemoryTicketStore(POOL, state),
    prover: stubProver,
    fetchImpl,
  });
  // Unit test seam: tree sync against a live pool is covered by the testnet
  // E2E; here we hand the client a local tree with the fixture leaf.
  const tree = new MerkleTree(20, [BigInt("0x" + ticket.commitment)]);
  (client as unknown as { syncTree: () => Promise<MerkleTree> }).syncTree = async () => tree;
  await client.init();
  return { client, ticket };
}

function challengeResponse(error = "payment_required"): Response {
  const body = { ...challenge, error };
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: { "content-type": "application/json", "PAYMENT-REQUIRED": base64EncodeJson(body) },
  });
}

test("fetch wrapper pays a 402, retries with PAYMENT-SIGNATURE, marks spent on success", async () => {
  let calls = 0;
  let retryHeader: string | null = null;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    calls++;
    if (calls === 1) return challengeResponse();
    retryHeader = new Headers(init?.headers).get("payment-signature");
    return new Response(JSON.stringify({ answer: "ok" }), {
      status: 200,
      headers: {
        "PAYMENT-RESPONSE": base64EncodeJson({
          ticketAccepted: true,
          settlement: "pending",
          proofHash: "ab".repeat(32),
        }),
      },
    });
  }) as typeof fetch;
  const { client } = await makeClient(fetchImpl);
  const { response, receipt } = await client.fetch("http://merchant.test/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: "hi" }),
  });
  assert.equal(response.status, 200);
  assert.equal(receipt?.settlement, "pending");
  assert.equal(receipt?.merchant, MERCHANT);
  assert.ok(retryHeader);
  const payload = base64DecodeJson<PaymentPayload>(retryHeader!);
  assert.equal(payload.x402Version, 2);
  assert.equal(payload.accepted.scheme, "shadow-pass");
  assert.equal(payload.accepted.extra?.pool, POOL);
  assert.match(payload.payload.nullifierHash, /^0x[0-9a-f]{64}$/);
  assert.equal(await client.unspentCount(), 0);
  const spends = await client.recentSpends();
  assert.equal(spends.length, 1);
  assert.equal(spends[0]!.merchant, MERCHANT);
});

test("no unspent tickets -> NoTicketsError", async () => {
  const fetchImpl = (async () => challengeResponse()) as typeof fetch;
  const { client } = await makeClient(fetchImpl, false);
  await assert.rejects(
    client.fetch("http://merchant.test/ask", { method: "POST", body: "{}" }),
    NoTicketsError,
  );
});

test("nullifier_reused burns the ticket locally; unknown_root does not", async () => {
  let calls = 0;
  const reusedFetch = (async () => {
    calls++;
    return calls === 1 ? challengeResponse() : challengeResponse("nullifier_reused");
  }) as typeof fetch;
  const a = await makeClient(reusedFetch);
  await assert.rejects(
    a.client.fetch("http://merchant.test/ask", { method: "POST", body: "{}" }),
    (err: unknown) => err instanceof PaymentRejectedError && err.reason === "nullifier_reused",
  );
  assert.equal(await a.client.unspentCount(), 0);

  calls = 0;
  const unknownFetch = (async () => {
    calls++;
    return calls === 1 ? challengeResponse() : challengeResponse("unknown_root");
  }) as typeof fetch;
  const b = await makeClient(unknownFetch);
  await assert.rejects(
    b.client.fetch("http://merchant.test/ask", { method: "POST", body: "{}" }),
    UnknownRootError,
  );
  assert.equal(await b.client.unspentCount(), 1);
});

test("non-402 responses pass through without spending", async () => {
  const fetchImpl = (async () => new Response("free", { status: 200 })) as typeof fetch;
  const { client } = await makeClient(fetchImpl);
  const { response, receipt } = await client.fetch("http://merchant.test/free");
  assert.equal(response.status, 200);
  assert.equal(receipt, undefined);
  assert.equal(await client.unspentCount(), 1);
});
