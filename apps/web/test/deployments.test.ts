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

import { SETTLEMENT_FEE_MEASURED } from "../lib/deployments.ts";

test("settlement fee line is derived from the recorded evidence batch", () => {
  assert.ok(SETTLEMENT_FEE_MEASURED, "evidence batch must record its fee");
  assert.equal(SETTLEMENT_FEE_MEASURED.batchCount, 3);
  // 283,000 stroops for the batch of 3 recorded 2026-12-17 (d37711ca…).
  assert.equal(SETTLEMENT_FEE_MEASURED.batchFeeStroops, 283_000n);
  assert.ok(Math.abs(SETTLEMENT_FEE_MEASURED.perProofStroops - 94_333.33) < 1);
  assert.ok(Math.abs(SETTLEMENT_FEE_MEASURED.pctOfTicket - 9.43) < 0.01);
  assert.match(SETTLEMENT_FEE_MEASURED.tx, /^[0-9a-f]{64}$/);
  assert.equal(SETTLEMENT_FEE_MEASURED.at.slice(0, 10), "2026-12-17");
});
