import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountNotFoundError,
  InsufficientBalanceError,
  MemoryTicketStore,
  NATIVE_XLM_SAC_TESTNET,
  PoolClient,
  RpcUnavailableError,
  ShadowPassClient,
  initPoseidon,
  isRpcTransportError,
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
  pool.config = async () => ({
    admin: signer.publicKey(),
    token: NATIVE_XLM_SAC_TESTNET,
    denomination: 1_000_000n,
    depth: 20,
  });
  pool.nativeBalance = async () => 100_000_000_000n;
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

test("buyTickets: insufficient balance / unfunded reject clearly, no pending tickets (#34/#33)", async () => {
  await initPoseidon();
  for (const [balance, ErrClass, code] of [
    [12_000_000n, InsufficientBalanceError, "insufficient_balance"], // 1.2 XLM, buying 20
    [null, AccountNotFoundError, "account_not_found"],
  ] as const) {
    const client = new ShadowPassClient({
      poolId: POOL,
      store: new MemoryTicketStore(POOL),
      prover: stubProver,
      signer,
    });
    const pool = client.pool as unknown as Record<string, unknown>;
    pool.setSimulationSource = () => {};
    pool.config = async () => ({
      admin: signer.publicKey(),
      token: NATIVE_XLM_SAC_TESTNET,
      denomination: 1_000_000n,
      depth: 20,
    });
    pool.nativeBalance = async () => balance;
    pool.deposit = async () => {
      throw new Error("deposit must not be attempted");
    };
    await assert.rejects(client.buyTickets(20), (err: unknown) => {
      assert.ok(err instanceof ErrClass, `expected ${ErrClass.name}, got ${String(err)}`);
      assert.equal((err as { code: string }).code, code);
      assert.doesNotMatch((err as Error).message, /BatchTooLarge/);
      return true;
    });
    assert.equal((await client.tickets()).length, 0, "no dead pending tickets left");
  }
});

test("dead RPC is rpc_unavailable, not 'Account not found' (#31)", async () => {
  const pool = new PoolClient({
    poolId: POOL,
    rpcUrl: "https://127.0.0.1:9",
    simulationSource: "GCUJWB2B5SO63STGZ4LSF62VBTHAYVFL3PLNG2MT3OUZJDKEXYJPCDTF",
  });
  await assert.rejects(pool.stats(), (err: unknown) => {
    assert.ok(err instanceof RpcUnavailableError, `got ${String(err)}`);
    assert.equal((err as RpcUnavailableError).code, "rpc_unavailable");
    assert.doesNotMatch((err as Error).message, /^Account not found/);
    return true;
  });
  assert.equal(isRpcTransportError(new Error("fetch failed")), true);
  assert.equal(isRpcTransportError({ response: { status: 503 } }), true);
  assert.equal(isRpcTransportError(new Error("Error(Contract, #12)")), false);
});
