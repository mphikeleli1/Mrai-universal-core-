import test from "node:test";
import assert from "node:assert/strict";
import {
  createCvIntakeSession, getNextCvIntakeJourneyStep, startCvIntakeSession,
  pauseCvIntakeSession, resumeCvIntakeSession, changeCvIntakeAnswer,
  deleteCvIntakeAnswer, setCvIntakeSectionComplete, isCvIntakeReadyForReview
} from "../src/core/jobs/cv-intake-controls.js";

const work = { role: "Shop assistant", description: "Helped customers." };
const started = () => startCvIntakeSession(createCvIntakeSession());

test("starts with an explanation stage before asking for candidate information", () => {
  const session = createCvIntakeSession();
  assert.equal(getNextCvIntakeJourneyStep(session), "start");
  assert.equal(session.started, false);
  assert.equal(getNextCvIntakeJourneyStep(startCvIntakeSession(session)), "name");
});
test("pause and resume preserve the candidate's answers", () => {
  let session = changeCvIntakeAnswer(started(), "name", null, "Sam Example");
  const paused = pauseCvIntakeSession(session);
  assert.equal(getNextCvIntakeJourneyStep(paused), "paused");
  assert.equal(isCvIntakeReadyForReview(paused), false);
  const resumed = resumeCvIntakeSession(paused);
  assert.equal(resumed.answers.name, "Sam Example");
  assert.equal(resumed.status, "ACTIVE");
});
test("allows changing an individual answer and reopens its section", () => {
  let session = changeCvIntakeAnswer(started(), "workHistory", 0, work);
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  session = changeCvIntakeAnswer(session, "workHistory", 0, { ...work, description: "Served customers." });
  assert.equal(session.answers.workHistory[0].description, "Served customers.");
  assert.equal(session.progress.workHistoryComplete, false);
});
test("allows deleting answers while paused and reopens their section", () => {
  let session = changeCvIntakeAnswer(started(), "workHistory", 0, work);
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  const paused = pauseCvIntakeSession(session);
  const deleted = deleteCvIntakeAnswer(paused, "workHistory", 0);
  assert.deepEqual(deleted.answers.workHistory, []);
  assert.equal(deleted.progress.workHistoryComplete, false);
  assert.equal(deleted.status, "PAUSED");
});
test("deleting the name while paused clears its completion flag", () => {
  const session = changeCvIntakeAnswer(started(), "name", null, "Sam Example");
  const deleted = deleteCvIntakeAnswer(pauseCvIntakeSession(session), "name");
  assert.equal(deleted.answers.name, null);
  assert.equal(deleted.progress.nameProvided, false);
});
test("empty sections complete only after explicit completion", () => {
  let session = changeCvIntakeAnswer(started(), "name", null, "Sam Example");
  session = setCvIntakeSectionComplete(session, "workHistory", true);
  assert.equal(getNextCvIntakeJourneyStep(session), "education");
});
test("paused and incomplete sessions cannot reach review", () => {
  let session = started();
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
test("does not mutate prior sessions and returns immutable independent state", () => {
  const initial = createCvIntakeSession();
  const prior = changeCvIntakeAnswer(startCvIntakeSession(initial), "workHistory", 0, work);
  const next = changeCvIntakeAnswer(prior, "workHistory", 0, { ...work, description: "New wording." });
  assert.equal(initial.started, false);
  assert.equal(prior.answers.workHistory[0].description, "Helped customers.");
  assert.equal(Object.isFrozen(next), true);
  assert.equal(Object.isFrozen(next.answers), true);
});
test("rejects edits while paused and invalid answer locations", () => {
  const paused = pauseCvIntakeSession(started());
  assert.throws(() => changeCvIntakeAnswer(paused, "name", null, "Sam"), /not active/);
  assert.throws(() => changeCvIntakeAnswer(started(), "workHistory", 2, work), /location is invalid/);
});
test("validates required text, limits and control characters", () => {
  const session = started();
  for (const value of [123, "", "  ", "bad\u0000text", "bad\u0085text", "x".repeat(121)]) {
    assert.throws(() => changeCvIntakeAnswer(session, "name", null, value), /invalid/);
  }
  assert.throws(() => changeCvIntakeAnswer(session, "workHistory", 0,
    { role: 123, description: "Valid description" }), /Work role is invalid/);
  assert.throws(() => changeCvIntakeAnswer(session, "workHistory", 0,
    { role: "x".repeat(121), description: "Valid description" }), /Work role is invalid/);
  assert.throws(() => changeCvIntakeAnswer(session, "workHistory", 0,
    { role: "Valid role", description: "x".repeat(2001) }), /Work description is invalid/);
  assert.throws(() => changeCvIntakeAnswer(session, "education", 0,
    { qualification: "Valid", institution: "bad\u0001text" }), /Institution is invalid/);
});
test("validates skill origin and accepted values", () => {
  const session = started();
  assert.throws(() => changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "invented" }), /Skill origin or acceptance is invalid/);
  assert.throws(() => changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "suggestion", accepted: "yes" }), /Skill origin or acceptance is invalid/);
  assert.throws(() => changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "candidate", accepted: true }), /Skill origin or acceptance is invalid/);
  assert.equal(changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "suggestion", accepted: false }).answers.skills[0].accepted, false);
  assert.equal(changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "suggestion", accepted: true }).answers.skills[0].accepted, true);
  assert.equal(changeCvIntakeAnswer(session, "skills", 0,
    { text: "Excel", origin: "candidate" }).answers.skills[0].origin, "candidate");
});
test("rejects nested caller-owned values instead of freezing them", () => {
  const nested = { role: "Assistant", description: "Work", extra: { mutable: true } };
  assert.throws(() => changeCvIntakeAnswer(started(), "workHistory", 0, nested), /invalid shape/);
  assert.equal(Object.isFrozen(nested.extra), false);
  assert.equal(nested.extra.mutable, true);
});
test("rejects malformed imported sessions and non-primitive answer fields", () => {
  const malformed = {
    ...started(),
    answers: { name: "Sam", workHistory: [{ role: "Role", description: { value: "nested" } }], education: [], skills: [] },
    progress: { nameProvided: true, workHistoryComplete: false, educationComplete: false, skillsComplete: false }
  };
  assert.throws(() => getNextCvIntakeJourneyStep(malformed), /Work description is invalid/);
});
