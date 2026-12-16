import assert from "node:assert/strict";
import { test } from "node:test";
import { DISCLAIMER, SUGGESTED_QUESTIONS, answerQuestion } from "../src/answers.js";

test("suggested questions all get specific canned answers", () => {
  for (const q of SUGGESTED_QUESTIONS) {
    const answer = answerQuestion(q);
    assert.ok(answer.length > 100, q);
    assert.ok(!answer.includes("small set of demo topics"), q);
  }
});

test("keyword matching is case-insensitive; unknown topics get the safe default", () => {
  assert.match(answerQuestion("IBUPROFEN and blood pressure?"), /NSAIDs/);
  assert.match(answerQuestion("chest pain since yesterday"), /urgent/);
  assert.match(answerQuestion("what is the capital of France?"), /general information/);
  assert.match(DISCLAIMER, /not medical advice/);
});
