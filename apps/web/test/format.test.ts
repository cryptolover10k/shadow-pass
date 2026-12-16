import assert from "node:assert/strict";
import { test } from "node:test";
import {
  depositTxCount,
  isToday,
  shortAddress,
  shortHash,
  stroopsToXlm,
  timeAgo,
} from "../lib/format.ts";

test("stroopsToXlm trims to ticket denomination", () => {
  assert.equal(stroopsToXlm(100_000n), "0.01");
  assert.equal(stroopsToXlm(300_000n), "0.03");
  assert.equal(stroopsToXlm(10_000_000n), "1");
  assert.equal(stroopsToXlm(0n), "0");
  assert.equal(stroopsToXlm("12345678"), "1.2345678");
});

test("depositTxCount respects the 32/tx pool cap", () => {
  assert.equal(depositTxCount(1), 1);
  assert.equal(depositTxCount(32), 1);
  assert.equal(depositTxCount(33), 2);
  assert.equal(depositTxCount(100), 4);
  assert.equal(depositTxCount(0), 0);
});

test("shortAddress / shortHash", () => {
  assert.equal(shortAddress("GB2BG4QTZKHDEW6IWMGCC5DY3W57XAQCKO4WACNVHIB55XNEFBLZ56GS"), "GB2B…56GS");
  assert.equal(shortHash("fb0fda079e93cac45418e029bdfd3d79fb600b0aa074c72ee1b895f8754508e4"), "0xfb0fda07…08e4");
});

test("timeAgo / isToday", () => {
  const now = new Date("2026-12-16T20:00:00Z");
  assert.equal(timeAgo("2026-12-16T19:58:00Z", now), "2 min ago");
  assert.equal(timeAgo("2026-12-16T17:00:00Z", now), "3 h ago");
  assert.equal(isToday(now.toISOString(), now), true);
  assert.equal(isToday("2026-12-15T23:00:00", new Date("2026-12-16T01:00:00")), false);
});
