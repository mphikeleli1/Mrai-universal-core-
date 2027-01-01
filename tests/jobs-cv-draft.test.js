import test from "node:test";
import assert from "node:assert/strict";
import { buildPrivateCvDraft } from "../src/core/jobs/cv-draft.js";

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
