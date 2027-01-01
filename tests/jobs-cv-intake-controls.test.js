import test from "node:test";
import assert from "node:assert/strict";
import {
  createCvIntakeSession, getNextCvIntakeJourneyStep, startCvIntakeSession,
  pauseCvIntakeSession, resumeCvIntakeSession, changeCvIntakeAnswer,
  deleteCvIntakeAnswer, setCvIntakeSectionComplete, isCvIntakeReadyForReview
} from "../src/core/jobs/cv-intake-controls.js";

const work = { role: "Shop assistant", description: "Helped customers." };
test("starts with an explanation stage before asking for candidate information", () => {
  const session = createCvIntakeSession();
  assert.equal(getNextCvIntakeJourneyStep(session), "start");
  assert.equal(session.started, false);
  assert.equal(getNextCvIntakeJourneyStep(startCvIntakeSession(session)), "name");
});
test("pause and resume preserve the candidate's answers", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");
  const paused = pauseCvIntakeSession(session);
  assert.equal(getNextCvIntakeJourneyStep(paused), "paused");
  assert.equal(isCvIntakeReadyForReview(paused), false);
  const resumed = resumeCvIntakeSession(paused);
  assert.equal(resumed.answers.name, "Sam Example");
  assert.equal(resumed.status, "ACTIVE");
});
test("allows changing an individual answer and reopens its section", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "workHistory", 0, work);
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = changeCvIntakeAnswer(session, "workHistory", 0, { ...work, description: "Served customers." });
  assert.equal(session.answers.workHistory[0].description, "Served customers.");
  assert.equal(session.progress.workHistoryComplete, false);
});
test("allows deleting an answer and reopens its section", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "workHistory", 0, work);
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = deleteCvIntakeAnswer(session, "workHistory", 0);
  assert.deepEqual(session.answers.workHistory, []);
  assert.equal(session.progress.workHistoryComplete, false);
});
test("deleting the name clears its completion flag", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = deleteCvIntakeAnswer(session, "name");
  assert.equal(session.answers.name, null);
  assert.equal(session.progress.nameProvided, false);
});
test("an empty section is complete only after explicit completion", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  assert.equal(getNextCvIntakeJourneyStep(session), "education");
});
test("paused and incomplete sessions cannot reach review", () => {
  let session = startCvIntakeSession(createCvIntakeSession());
  for (const section of ["workHistory", "education", "skills"]) {
    session = setCvIntakeSectionComplete(session, section, true);
  }
  assert.equal(isCvIntakeReadyForReview(session), false);
  session = changeCvIntakeAnswer(session, "name", null, "Sam Example");
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = setCvIntakeSectionComplete(session, "education", true);
  session = setCvIntakeSectionComplete(session, "skills", true);
  assert.equal(isCvIntakeReadyForReview(session), true);
  assert.equal(isCvIntakeReadyForReview(pauseCvIntakeSession(session)), false);
});
test("does not mutate prior sessions and returns immutable state", () => {
  const initial = createCvIntakeSession();
  const started = startCvIntakeSession(initial);
  assert.equal(initial.started, false);
  assert.equal(Object.isFrozen(started), true);
  assert.equal(Object.isFrozen(started.answers), true);
});
test("rejects edits while paused and invalid answer locations", () => {
  const paused = pauseCvIntakeSession(startCvIntakeSession(createCvIntakeSession()));
  assert.throws(() => changeCvIntakeAnswer(paused, "name", null, "Sam"), /not active/);
  const active = startCvIntakeSession(createCvIntakeSession());
  assert.throws(() => changeCvIntakeAnswer(active, "workHistory", 2, work), /location is invalid/);
});
