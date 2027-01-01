import test from "node:test";
import assert from "node:assert/strict";
import { buildPrivateCvDraft, renderPrivateCvDraft } from "../src/core/jobs/cv-draft.js";
import { preparePrivateCvRevision } from "../src/core/jobs/cv-revision.js";

function originalDraft() {
  return buildPrivateCvDraft({
    name: "Sam Example",
    workHistory: [{ role: "Shop assistant", description: "Helped customers." }],
    education: [],
    skills: [{ text: "Customer service", origin: "candidate" }]
  });
}
function revisedInput() {
  return {
    name: "Sam Example",
    workHistory: [{ role: "Shop assistant", description: "Assisted customers and packed shelves." }],
    education: [],
    skills: [{ text: "Customer service", origin: "candidate" }]
  };
}

test("prepares a new private draft from candidate-supplied corrections", () => {
  const original = originalDraft();
  const result = preparePrivateCvRevision(original, "request_changes", revisedInput());
  assert.equal(result.status, "AWAITING_CANDIDATE_REVIEW");
  assert.match(result.renderedText, /Assisted customers and packed shelves/);
  assert.equal(result.renderedText, renderPrivateCvDraft(result.draft));
  assert.equal(result.draft.delivery, "PRIVATE_ONLY");
});

test("does not mutate or replace the original draft", () => {
  const original = originalDraft();
  const before = renderPrivateCvDraft(original);
  const result = preparePrivateCvRevision(original, "request_changes", revisedInput());
  assert.equal(renderPrivateCvDraft(original), before);
  assert.match(before, /Helped customers/);
  assert.doesNotMatch(before, /Assisted customers/);
  assert.notEqual(result.draft, original);
});

test("requires an explicit request for changes", () => {
  for (const response of [undefined, null, "", "yes", "confirm_correct", true]) {
    assert.throws(
      () => preparePrivateCvRevision(originalDraft(), response, revisedInput()),
      /explicit request_changes/
    );
  }
});

test("rejects an invalid current draft and invalid revised candidate data", () => {
  assert.throws(
    () => preparePrivateCvRevision({ ...originalDraft(), status: "SUBMITTED" }, "request_changes", revisedInput()),
    /not ready for private review/
  );
  assert.throws(
    () => preparePrivateCvRevision(originalDraft(), "request_changes", {
      ...revisedInput(), name: " "
    }),
    /Candidate name is invalid/
  );
});

test("does not expose sending, storage or application-submission operations", () => {
  const result = preparePrivateCvRevision(originalDraft(), "request_changes", revisedInput());
  assert.deepEqual(Object.keys(result).sort(), ["draft", "renderedText", "status"]);
  assert.equal("send" in result, false);
  assert.equal("submit" in result, false);
  assert.equal(Object.isFrozen(result), true);
});
