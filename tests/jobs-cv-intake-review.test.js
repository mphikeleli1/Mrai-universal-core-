import test from "node:test";
import assert from "node:assert/strict";
import {
  changeCvIntakeAnswer,
  createCvIntakeSession,
  setCvIntakeSectionComplete,
  startCvIntakeSession,
  pauseCvIntakeSession
} from "../src/core/jobs/cv-intake-controls.js";
import { preparePrivateCvIntakeReview } from "../src/core/jobs/cv-intake-review.js";

function completedSession() {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");
  session = changeCvIntakeAnswer(session, "workHistory", 0, {
    role: "Shop assistant",
    description: "Helped customers and packed shelves."
  });
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = changeCvIntakeAnswer(session, "education", 0, {
    qualification: "Grade 12",
    institution: "Example School"
  });
  session = setCvIntakeSectionComplete(session, "education", true);
  session = changeCvIntakeAnswer(session, "skills", 0, {
    text: "Customer service",
    origin: "candidate"
  });
  session = changeCvIntakeAnswer(session, "skills", 1, {
    text: "Stock control",
    origin: "suggestion",
    accepted: true
  });
  session = setCvIntakeSectionComplete(session, "skills", true);
  return session;
}

test("prepares a completed intake as a private candidate-review draft", () => {
  const result = preparePrivateCvIntakeReview(completedSession());

  assert.equal(result.draft.status, "AWAITING_CANDIDATE_REVIEW");
  assert.equal(result.draft.delivery, "PRIVATE_ONLY");
  assert.equal(result.draft.name, "Sam Example");
  assert.deepEqual(result.draft.workHistory, [{
    role: "Shop assistant",
    description: "Helped customers and packed shelves."
  }]);
  assert.deepEqual(result.draft.skills, [
    { text: "Customer service", origin: "candidate" },
    { text: "Stock control", origin: "candidate_accepted_suggestion" }
  ]);
  assert.match(result.renderedText, /Sam Example/);
  assert.match(result.renderedText, /Shop assistant/);
  assert.match(result.renderedText, /Stock control/);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.draft), true);
});

test("does not prepare a draft before every section is explicitly complete", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");

  assert.throws(
    () => preparePrivateCvIntakeReview(session),
    /not ready for candidate review/
  );
});

test("does not prepare a draft from a paused session", () => {
  const session = completedSession();
  const paused = pauseCvIntakeSession(session);

  assert.throws(
    () => preparePrivateCvIntakeReview(paused),
    /not ready for candidate review/
  );
});

test("does not include an unaccepted suggested skill", () => {
  let session = completedSession();
  session = changeCvIntakeAnswer(session, "skills", 1, {
    text: "Stock control",
    origin: "suggestion",
    accepted: false
  });
  session = setCvIntakeSectionComplete(session, "skills", true);

  const result = preparePrivateCvIntakeReview(session);
  assert.doesNotMatch(result.renderedText, /Stock control/);
  assert.deepEqual(result.draft.skills, [
    { text: "Customer service", origin: "candidate" }
  ]);
});

test("fails safely when name completion is flagged but the name is missing", () => {
  const complete = completedSession();
  const inconsistent = {
    ...complete,
    answers: { ...complete.answers, name: null }
  };

  assert.throws(
    () => preparePrivateCvIntakeReview(inconsistent),
    /Candidate name is invalid/
  );
});
