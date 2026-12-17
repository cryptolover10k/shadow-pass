import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ensureMerchantFunded,
  keypairFromSeedValue,
  parseMerchantSeed,
  parseNonNegativeInt,
  resolveMerchantKeypair,
} from "../src/config.js";

// Known vector: seed bytes 0x00..0x1f. This is a published test vector,
// not a real credential — never fund or use it.
const SEED_HEX = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const SEED_ADDRESS = "GAB2CB576PHBBPQ5ODORRZ2LYCMWPZGWGCN2KDK7DXOIMZASKUY3QZ6Q";

test("seed derivation: hex seed yields the known address, deterministically", () => {
  assert.equal(keypairFromSeedValue(SEED_HEX).publicKey(), SEED_ADDRESS);
  assert.equal(keypairFromSeedValue(SEED_HEX).publicKey(), SEED_ADDRESS);
  assert.equal(
    keypairFromSeedValue(SEED_HEX.toUpperCase()).publicKey(),
    SEED_ADDRESS,
  );
});

test("seed derivation: base64 seed (Render generateValue format) yields same address", () => {
  const base64 = Buffer.from(SEED_HEX, "hex").toString("base64");
  assert.equal(base64.length, 44); // 32 bytes, base64-encoded, padded
  assert.equal(keypairFromSeedValue(base64).publicKey(), SEED_ADDRESS);
  const base64url = Buffer.from(SEED_HEX, "hex").toString("base64url");
  assert.equal(keypairFromSeedValue(base64url).publicKey(), SEED_ADDRESS);
});

test("seed parsing rejects wrong lengths and garbage", () => {
  assert.throws(() => parseMerchantSeed("abcd"), /32 bytes/);
  assert.throws(() => parseMerchantSeed("00".repeat(31)), /32 bytes/);
  assert.throws(() => parseMerchantSeed("not a seed!!"), /neither/);
  assert.throws(() => parseMerchantSeed(""), /neither|32 bytes/);
});

test("config precedence: seed > secret > local file", async () => {
  const secretKp = Keypair.random();
  let localCalls = 0;
  const loadLocal = async () => {
    localCalls++;
    return Keypair.random();
  };

  const fromSeed = await resolveMerchantKeypair(
    { MERCHANT_SEED_HEX: SEED_HEX, MERCHANT_SECRET: secretKp.secret() },
    loadLocal,
  );
  assert.equal(fromSeed.source, "seed");
  assert.equal(fromSeed.keypair.publicKey(), SEED_ADDRESS);
  assert.equal(localCalls, 0);

  const fromSecret = await resolveMerchantKeypair(
    { MERCHANT_SECRET: secretKp.secret() },
    loadLocal,
  );
  assert.equal(fromSecret.source, "secret");
  assert.equal(fromSecret.keypair.publicKey(), secretKp.publicKey());
  assert.equal(localCalls, 0);

  const fromLocal = await resolveMerchantKeypair({}, loadLocal);
  assert.equal(fromLocal.source, "local-file");
  assert.equal(localCalls, 1);
});

test("ensureMerchantFunded is a no-op when the account exists", async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(String(url));
    return { ok: true, status: 200 } as Response;
  }) as typeof fetch;
  const result = await ensureMerchantFunded(SEED_ADDRESS, { fetchFn, pollMs: 1 });
  assert.deepEqual(result, { alreadyFunded: true, fundedNow: false });
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /horizon-testnet/);
});

test("ensureMerchantFunded friendbot-funds a missing account, then polls", async () => {
  let horizonCalls = 0;
  const fetchFn = (async (url: string) => {
    const u = String(url);
    if (u.includes("friendbot")) return { ok: true, status: 200 } as Response;
    horizonCalls++;
    // 404 before funding, 200 after.
    return horizonCalls === 1
      ? ({ ok: false, status: 404 } as Response)
      : ({ ok: true, status: 200 } as Response);
  }) as typeof fetch;
  const result = await ensureMerchantFunded(SEED_ADDRESS, { fetchFn, pollMs: 1 });
  assert.deepEqual(result, { alreadyFunded: false, fundedNow: true });
});

test("parseNonNegativeInt falls back on garbage, keeps 0 (disable)", () => {
  assert.equal(parseNonNegativeInt(undefined, 3), 3);
  assert.equal(parseNonNegativeInt("", 3), 3);
  assert.equal(parseNonNegativeInt("5", 3), 5);
  assert.equal(parseNonNegativeInt("0", 3), 0);
  assert.equal(parseNonNegativeInt("-1", 3), 3);
  assert.equal(parseNonNegativeInt("soon", 60000), 60000);
});
