import test from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, failureMessage } from "../src/core/messages/message-catalogue.js";
import { checkPlainText, checkClarification } from "../src/core/messages/wording-rules.js";
import { guardClarification } from "../src/core/messages/message-guard.js";

test("every catalogue sentence is plain text", () => {
  for (const [name, text] of Object.entries(MESSAGES)) {
    assert.equal(checkPlainText(text).ok, true, name);
  }
});

test("every failure message says nothing was started or changed", () => {
  for (const [name, text] of Object.entries(MESSAGES)) {
    if (name.startsWith("failure_")) assert.match(text, /Nothing was started or changed\./, name);
  }
  assert.match(MESSAGES.received_test, /haven't started anything/);
});

test("failure reasons map to catalogue sentences and unknown reasons use the service sentence", () => {
  assert.equal(failureMessage("ALLOWANCE_EXHAUSTED"), MESSAGES.failure_allowance);
  assert.equal(failureMessage("JOB_EXPIRED"), MESSAGES.failure_expired);
  assert.equal(failureMessage("ATTEMPTS_EXHAUSTED"), MESSAGES.failure_understand);
  assert.equal(failureMessage("PROVIDER_TIMEOUT"), MESSAGES.failure_timeout);
  assert.equal(failureMessage("PROVIDER_ERROR"), MESSAGES.failure_service);
  assert.equal(failureMessage("PAYLOAD_INVALID"), MESSAGES.failure_unreadable);
  assert.equal(failureMessage("SOMETHING_NEW"), MESSAGES.failure_service);
});

test("the fallback clarification passes the clarification rules", () => {
  assert.equal(checkClarification(MESSAGES.clarification_fallback).ok, true);
});

test("a short, plain, single question passes unchanged", () => {
  const text = "Are you applying for your first year, or are you already studying?";
  const result = guardClarification(text);
  assert.equal(result.replaced, false);
  assert.equal(result.text, text);
});

test("hard words, two questions, long text and missing next step are replaced with the fallback", () => {
  const tenWords = "x x x x x x x x x x.";
  const cases = [
    ["Please provide the requisite documentation to initiate the process.", "HARD_WORD"],
    ["Which university? Which year?", "TWO_QUESTIONS"],
    [tenWords + " " + tenWords + " " + tenWords, "TOO_LONG"],
    ["x ".repeat(30).trim() + "?", "LONG_SENTENCE"],
    ["I need more detail", "NO_NEXT_STEP"],
    ["", "EMPTY"],
    [null, "EMPTY"]
  ];
  for (const [text, reason] of cases) {
    const result = guardClarification(text);
    assert.equal(result.replaced, true, String(text));
    assert.equal(result.reason, reason, String(text));
    assert.equal(result.text, MESSAGES.clarification_fallback);
  }
});

test("a replaced message never leaks the original text", () => {
  const original = "Please provide the requisite documentation for PRIVATE-DETAIL.";
  assert.equal(guardClarification(original).text.includes("PRIVATE-DETAIL"), false);
});
