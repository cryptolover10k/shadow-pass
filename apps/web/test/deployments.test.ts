import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CURRENT_POOL_EVIDENCE,
  HISTORY_SDK_E2E,
  NORMAL_TRAIL,
  POOL_DEPLOYMENT,
} from "../lib/deployments.ts";

test("current-pool evidence is recorded for the live pool and merchant", () => {
  assert.ok(CURRENT_POOL_EVIDENCE, "run npm run evidence:current-pool");
  assert.equal(CURRENT_POOL_EVIDENCE.pool, POOL_DEPLOYMENT.contractId);
  assert.equal(CURRENT_POOL_EVIDENCE.denominationStroops, POOL_DEPLOYMENT.denomination);
  assert.match(CURRENT_POOL_EVIDENCE.depositTx, /^[0-9a-f]{64}$/);
  assert.match(CURRENT_POOL_EVIDENCE.settlementTx, /^[0-9a-f]{64}$/);
  assert.notEqual(CURRENT_POOL_EVIDENCE.depositTx, CURRENT_POOL_EVIDENCE.settlementTx);
  assert.equal(CURRENT_POOL_EVIDENCE.settlementCount, 3);
  assert.equal(
    BigInt(CURRENT_POOL_EVIDENCE.settlementAmountStroops),
    3n * BigInt(POOL_DEPLOYMENT.denomination),
  );
});

test("previous pool evidence is history only, distinct from current", () => {
  assert.ok(HISTORY_SDK_E2E);
  assert.notEqual(HISTORY_SDK_E2E.depositTx, CURRENT_POOL_EVIDENCE?.depositTx);
  assert.ok(HISTORY_SDK_E2E.settleBatchTxs.length >= 1);
});

test("normal trail is 3 payments of one ticket to the current merchant", () => {
  assert.ok(NORMAL_TRAIL);
  assert.equal(NORMAL_TRAIL.txs.length, 3);
  assert.equal(NORMAL_TRAIL.amountStroops, POOL_DEPLOYMENT.denomination);
  assert.equal(NORMAL_TRAIL.to, CURRENT_POOL_EVIDENCE?.merchant);
});
