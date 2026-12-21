import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MemoryTicketStore,
  ShadowPassClient,
  initPoseidon,
  type Prover,
  type TransactionSigner,
} from "../src/index.js";

const POOL = "CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME";
const stubProver: Prover = {
  async prove() {
    throw new Error("not used in buy tests");
  },
};
const signer = {
  publicKey: () => "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
} as unknown as TransactionSigner;

test("buyTickets: concurrent buys are serialised, both land (#20)", async () => {
  await initPoseidon();
  const client = new ShadowPassClient({
    poolId: POOL,
    store: new MemoryTicketStore(POOL),
    prover: stubProver,
    signer,
  });
  const pool = client.pool as unknown as Record<string, unknown>;
  let inFlight = 0;
  let maxInFlight = 0;
  let deposits = 0;
  pool.setSimulationSource = () => {};
  pool.stats = async () => ({
    nextLeafIndex: 0,
    totalDeposits: 0,
    totalRedeemed: 0,
    latestRoot: "0".repeat(64),
  });
  pool.deposit = async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 30));
    inFlight--;
    deposits++;
    return { hash: `tx${deposits}`, feeCharged: "100" };
  };
  // Post-buy sync is best-effort in buyTickets; make it fail fast offline.
  pool.health = async () => {
    throw new Error("offline stub");
  };
  await client.init();
  const [a, b] = await Promise.all([client.buyTickets(5), client.buyTickets(5)]);
  assert.equal(a.tickets.length, 5);
  assert.equal(b.tickets.length, 5);
  assert.equal(deposits, 2);
  assert.equal(maxInFlight, 1, "deposits must never overlap");
  assert.equal(await client.unspentCount(), 10);
});
