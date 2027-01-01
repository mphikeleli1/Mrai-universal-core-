import test from "node:test";
import assert from "node:assert/strict";
import { buildPrivateCvDraft, renderPrivateCvDraft } from "../src/core/jobs/cv-draft.js";

const syntheticInput = () => ({
  name: "Sam Example",
  workHistory: [
    { role: "Shop assistant", description: "Helped customers and packed shelves." }
  ],
  education: [
    { qualification: "Grade 12", institution: "Example School" }
  ],
  skills: [
    { text: "Customer service", origin: "candidate" },
    { text: "Stock control", origin: "suggestion", accepted: true },
    { text: "Cash handling", origin: "suggestion", accepted: false }
  ]
});

test("builds a private draft using only candidate-provided statements", () => {
  const draft = buildPrivateCvDraft(syntheticInput());
  assert.equal(draft.name, "Sam Example");
  assert.deepEqual(draft.workHistory, [
    { role: "Shop assistant", description: "Helped customers and packed shelves." }
  ]);
  assert.deepEqual(draft.education, [
    { qualification: "Grade 12", institution: "Example School", details: null }
  ]);
  assert.deepEqual(draft.skills, [
    { text: "Customer service", origin: "candidate" },
    { text: "Stock control", origin: "candidate_accepted_suggestion" }
  ]);
  assert.equal(draft.status, "AWAITING_CANDIDATE_REVIEW");
  assert.equal(draft.delivery, "PRIVATE_ONLY");
});

test("does not add an unaccepted suggested skill", () => {
  const draft = buildPrivateCvDraft({
    name: "Sam Example",
    skills: [{ text: "Leadership", origin: "suggestion", accepted: false }]
  });
  assert.deepEqual(draft.skills, []);
});

test("preserves candidate wording rather than rewriting claims", () => {
  const input = syntheticInput();
  input.workHistory[0].description = "I helped customers and packed shelves.";
  assert.equal(buildPrivateCvDraft(input).workHistory[0].description,
    "I helped customers and packed shelves.");
});

test("rejects missing names, malformed items and unknown fields", () => {
  assert.throws(() => buildPrivateCvDraft({}), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({ name: "Sam", extra: "ignored" }), /invalid shape/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", workHistory: [{ role: "Worker", description: "Did tasks", employer: "Example" }]
  }), /invalid shape/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", skills: [{ text: "Leadership", origin: "suggestion" }]
  }), /origin or acceptance is invalid/);
});

test("enforces bounded text and collection sizes", () => {
  assert.throws(() => buildPrivateCvDraft({ name: " " }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", workHistory: Array.from({ length: 21 }, () => ({
      role: "Worker", description: "Candidate statement"
    }))
  }), /at most 20 items/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", skills: [{ text: "x".repeat(161), origin: "candidate" }]
  }), /Skill is invalid/);
});

test("returns immutable output and exposes no send or submit operation", () => {
  const draft = buildPrivateCvDraft(syntheticInput());
  assert.equal(Object.isFrozen(draft), true);
  assert.equal(Object.isFrozen(draft.workHistory), true);
  assert.equal("send" in draft, false);
  assert.equal("submit" in draft, false);
});


test("renders a plain-text private review draft without unaccepted suggestions", () => {
  const draft = buildPrivateCvDraft(syntheticInput());
  const rendered = (renderPrivateCvDraft)(draft);
  assert.match(rendered, /WORK EXPERIENCE/);
  assert.match(rendered, /Shop assistant/);
  assert.match(rendered, /EDUCATION/);
  assert.match(rendered, /SKILLS/);
  assert.match(rendered, /Stock control/);
  assert.doesNotMatch(rendered, /Cash handling/);
  assert.match(rendered, /PRIVATE DRAFT/);
});

test("renderer rejects a draft with the wrong status or unaccepted skill", () => {
  const draft = buildPrivateCvDraft(syntheticInput());
  assert.throws(() => (renderPrivateCvDraft)({ ...draft, status: "SUBMITTED" }), /not ready/);
  const unsafe = { ...draft, skills: [{ text: "Invented", origin: "suggestion" }] };
  assert.throws(() => (renderPrivateCvDraft)(unsafe), /unaccepted skill/);
});

test("renderer rejects collections larger than the shared item limit", () => {
  const draft = buildPrivateCvDraft({ name: "Sam Example" });
  const tooManyWorkItems = { ...draft, workHistory: Array.from({ length: 21 }, () => ({
    role: "Worker", description: "Candidate statement"
  })) };
  const tooManyEducationItems = { ...draft, education: Array.from({ length: 21 }, () => ({
    qualification: "Grade 12", institution: null, details: null
  })) };
  const tooManySkills = { ...draft, skills: Array.from({ length: 21 }, () => ({
    text: "Customer service", origin: "candidate"
  })) };
  assert.throws(() => renderPrivateCvDraft(tooManyWorkItems), /not ready/);
  assert.throws(() => renderPrivateCvDraft(tooManyEducationItems), /not ready/);
  assert.throws(() => renderPrivateCvDraft(tooManySkills), /not ready/);
});


test("rejects accessor properties without executing their getters", () => {
  let getterCalls = 0;
  const input = { name: "Sam Example" };
  Object.defineProperty(input, "workHistory", {
    enumerable: true,
    get() { getterCalls += 1; return []; }
  });
  assert.throws(() => buildPrivateCvDraft(input), /invalid shape/);
  assert.equal(getterCalls, 0);

  const item = { description: "Candidate statement" };
  Object.defineProperty(item, "role", {
    enumerable: true,
    get() { getterCalls += 1; return "Worker"; }
  });
  assert.throws(() => buildPrivateCvDraft({ name: "Sam", workHistory: [item] }), /invalid shape/);
  assert.equal(getterCalls, 0);
});

test("rejects sparse arrays and accessor array entries", () => {
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => buildPrivateCvDraft({ name: "Sam", skills: sparse }), /dense data items/);

  let getterCalls = 0;
  const skills = [];
  Object.defineProperty(skills, "0", {
    enumerable: true,
    get() { getterCalls += 1; return { text: "Skill", origin: "candidate" }; }
  });
  assert.throws(() => buildPrivateCvDraft({ name: "Sam", skills }), /dense data items/);
  assert.equal(getterCalls, 0);
});

test("rejects control characters in candidate text fields", () => {
  assert.throws(() => buildPrivateCvDraft({ name: "Sam\nExample" }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", workHistory: [{ role: "Worker", description: "Line\nbreak" }]
  }), /Work description is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", education: [{ qualification: "Grade 12", details: "Bad\u0000text" }]
  }), /Education details is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", skills: [{ text: "Bad\u007fskill", origin: "candidate" }]
  }), /Skill is invalid/);
});


test("rejects Unicode line and paragraph separators in candidate text", () => {
  assert.throws(() => buildPrivateCvDraft({ name: "Sam\u2028Example" }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({ name: "Sam\u2029Example" }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", workHistory: [{ role: "Worker", description: "Line\u2028break" }]
  }), /Work description is invalid/);
});


test("rejects zero-width space and byte-order mark in candidate text", () => {
  assert.throws(() => buildPrivateCvDraft({ name: "Sam\\u200bExample" }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({ name: "Sam\\ufeffExample" }), /Candidate name is invalid/);
  assert.throws(() => buildPrivateCvDraft({
    name: "Sam", skills: [{ text: "Customer\\u200bservice", origin: "candidate" }]
  }), /Skill is invalid/);
});
