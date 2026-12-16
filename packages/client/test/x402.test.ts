import assert from "node:assert/strict";
import { test } from "node:test";
import {
  base64EncodeJson,
  parsePaymentRequired,
  parsePaymentResponse,
  selectShadowPassOption,
  type PaymentRequired,
} from "../src/index.js";

const POOL = "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";
const challenge: PaymentRequired = {
  x402Version: 2,
  error: "payment_required",
  resource: { url: "http://127.0.0.1:4021/ask" },
  accepts: [
    {
      scheme: "exact",
      network: "stellar:testnet",
      amount: "100000",
      asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      payTo: "GDWRTZPUOYQDVAFPN2UB4HAXFSKN6CIOF6GX4OBA2RG5JYE64CKXOW4O",
      maxTimeoutSeconds: 300,
    },
    {
      scheme: "shadow-pass",
      network: "stellar:testnet",
      amount: "100000",
      asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      payTo: "GDWRTZPUOYQDVAFPN2UB4HAXFSKN6CIOF6GX4OBA2RG5JYE64CKXOW4O",
      maxTimeoutSeconds: 300,
      extra: { pool: POOL, denomination: "100000", depth: 20 },
    },
  ],
};

test("parses v2 PAYMENT-REQUIRED header and selects shadow-pass option", () => {
  const headers = new Headers({ "PAYMENT-REQUIRED": base64EncodeJson(challenge) });
  const parsed = parsePaymentRequired(headers, "{}");
  assert.ok(parsed);
  const option = selectShadowPassOption(parsed, { pool: POOL, network: "stellar:testnet" });
  assert.equal(option?.scheme, "shadow-pass");
  assert.equal(option?.amount, "100000");
  assert.equal(selectShadowPassOption(parsed, { pool: "COTHER" }), null);
});

test("falls back to v1 body and maxAmountRequired", () => {
  const v1 = {
    x402Version: 1,
    accepts: [
      {
        scheme: "shadow-pass",
        network: "stellar:testnet",
        maxAmountRequired: "100000",
        asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        payTo: "GDWRTZPUOYQDVAFPN2UB4HAXFSKN6CIOF6GX4OBA2RG5JYE64CKXOW4O",
        extra: { pool: POOL, denomination: "100000", depth: 20 },
      },
    ],
  };
  const parsed = parsePaymentRequired(new Headers(), JSON.stringify(v1));
  assert.ok(parsed);
  assert.equal(parsed.accepts[0]!.amount, "100000");
  assert.equal(parsed.accepts[0]!.maxTimeoutSeconds, 60);
});

test("unparseable 402 returns null; PAYMENT-RESPONSE parses", () => {
  assert.equal(parsePaymentRequired(new Headers(), "not json"), null);
  const headers = new Headers({
    "PAYMENT-RESPONSE": base64EncodeJson({
      ticketAccepted: true,
      settlement: "pending",
      proofHash: "ab".repeat(32),
    }),
  });
  const resp = parsePaymentResponse(headers);
  assert.equal(resp?.ticketAccepted, true);
  assert.equal(resp?.settlement, "pending");
});
