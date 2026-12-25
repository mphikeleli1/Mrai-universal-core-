import test from "node:test";
import assert from "node:assert/strict";
import { TRANSITIONS, TERMINAL_STATES, canTransition, assertTransition, transitionRows } from "../src/core/tasks/task-state.js";

test("state table is the single complete lifecycle definition", () => {
  assert.deepEqual(Object.keys(TRANSITIONS), [
    "RECEIVED","CLARIFYING","READY_FOR_REVIEW","AWAITING_APPROVAL","APPROVED",
    "EXECUTING","PAUSED","OUTCOME_UNKNOWN","FAILED_RETRYABLE","NEEDS_HUMAN",
    "COMPLETED","REJECTED","FAILED_FINAL","CANCELLED","EXPIRED"
  ]);
  for (const state of TERMINAL_STATES) assert.deepEqual(TRANSITIONS[state], []);
  assert.equal(transitionRows().length, Object.values(TRANSITIONS).reduce((n, xs) => n + xs.length, 0));
});
test("every state pair is accepted only when explicitly listed", () => {
  for (const from of Object.keys(TRANSITIONS)) for (const to of Object.keys(TRANSITIONS)) {
    assert.equal(canTransition(from, to), TRANSITIONS[from].includes(to), `${from} -> ${to}`);
  }
});
test("approval and reconciliation gates protect exceptional transitions", () => {
  assert.throws(() => assertTransition("APPROVED", "EXECUTING"), { code: "APPROVAL_REQUIRED" });
  assert.throws(() => assertTransition("APPROVED", "EXECUTING", {
    approvalValid: true, approvalPlanHash: "old", currentPlanHash: "new"
  }), { code: "APPROVAL_REQUIRED" });
  assert.doesNotThrow(() => assertTransition("APPROVED", "EXECUTING", {
    approvalValid: true, approvalPlanHash: "same", currentPlanHash: "same"
  }));
  assert.throws(() => assertTransition("OUTCOME_UNKNOWN", "FAILED_RETRYABLE"), {
    code: "OUTCOME_RECONCILIATION_REQUIRED"
  });
  assert.doesNotThrow(() => assertTransition("OUTCOME_UNKNOWN", "FAILED_RETRYABLE", {
    reconciliationOutcome: "NOT_OCCURRED"
  }));
});
