import test from "node:test";
import assert from "node:assert/strict";
import { buildPrivateCvDraft, renderPrivateCvDraft } from "../src/core/jobs/cv-draft.js";
import { evaluatePrivateCvReviewResponse } from "../src/core/jobs/cv-review-decision.js";

function draft() {
  return buildPrivateCvDraft({
    name: "Sam Example",
    workHistory: [{ role: "Shop assistant", description: "Helped customers." }],
    education: [],
    skills: [{ text: "Customer service", origin: "candidate" }]
  });
}

test("records explicit confirmation of the exact private draft text supplied as displayed", () => {
  const privateDraft = draft();
  const displayedText = renderPrivateCvDraft(privateDraft);
  const result = evaluatePrivateCvReviewResponse(privateDraft, "confirm_correct", displayedText);
  assert.equal(result.status, "CANDIDATE_CONFIRMED_PRIVATE");
  assert.equal(result.response, "confirm_correct");
  assert.equal(result.reviewedText, displayedText);
  assert.match(result.reviewedText, /Sam Example/);
  assert.match(result.reviewedText, /Shop assistant/);
  assert.equal(Object.isFrozen(result), true);
});

test("records a request for changes against the same displayed text without changing the draft", () => {
  const privateDraft = draft();
  const displayedText = renderPrivateCvDraft(privateDraft);
  const result = evaluatePrivateCvReviewResponse(privateDraft, "request_changes", displayedText);
  assert.equal(result.status, "CHANGES_REQUESTED");
  assert.equal(result.response, "request_changes");
  assert.equal(privateDraft.status, "AWAITING_CANDIDATE_REVIEW");
  assert.equal(privateDraft.delivery, "PRIVATE_ONLY");
});

test("rejects missing or altered displayed text", () => {
  const privateDraft = draft();
  const displayedText = renderPrivateCvDraft(privateDraft);
  for (const supplied of [undefined, null, "", displayedText + " ", "different CV text"]) {
    assert.throws(
      () => evaluatePrivateCvReviewResponse(privateDraft, "confirm_correct", supplied),
      /Displayed CV text does not match/
    );
  }
});

test("rejects ambiguous, missing and non-string review responses", () => {
  const privateDraft = draft();
  const displayedText = renderPrivateCvDraft(privateDraft);
  for (const response of [undefined, null, "", "yes", "approve", true, {}, "confirm_correct "]) {
    assert.throws(
      () => evaluatePrivateCvReviewResponse(privateDraft, response, displayedText),
      /CV review response is invalid/
    );
  }
});

test("rejects a draft that is not awaiting private candidate review", () => {
  const invalid = { ...draft(), status: "CANDIDATE_CONFIRMED_PRIVATE" };
  assert.throws(
    () => evaluatePrivateCvReviewResponse(invalid, "confirm_correct", "Sam Example"),
    /not ready for private review/
  );
});

test("does not authorise sending or application submission", () => {
  const privateDraft = draft();
  const displayedText = renderPrivateCvDraft(privateDraft);
  const result = evaluatePrivateCvReviewResponse(privateDraft, "confirm_correct", displayedText);
  assert.deepEqual(Object.keys(result).sort(), ["response", "reviewedText", "status"]);
  assert.equal(result.status, "CANDIDATE_CONFIRMED_PRIVATE");
});
