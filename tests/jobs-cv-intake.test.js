import test from "node:test";
import assert from "node:assert/strict";
import { getNextCvIntakeStep } from "../src/core/jobs/cv-intake.js";

test("starts by asking for the candidate's preferred CV name", () => {
  assert.equal(getNextCvIntakeStep(), "name");
  assert.equal(getNextCvIntakeStep({}), "name");
});

test("moves through work history, education and skills in the approved order", () => {
  assert.equal(getNextCvIntakeStep({ nameProvided: true }), "work_history");
  assert.equal(getNextCvIntakeStep({
    nameProvided: true, workHistoryComplete: true
  }), "education");
  assert.equal(getNextCvIntakeStep({
    nameProvided: true, workHistoryComplete: true, educationComplete: true
  }), "skills");
});

test("moves to review only after every section is explicitly complete", () => {
  assert.equal(getNextCvIntakeStep({
    nameProvided: true,
    workHistoryComplete: true,
    educationComplete: true,
    skillsComplete: true
  }), "review");
});

test("does not infer that an empty section is complete", () => {
  assert.equal(getNextCvIntakeStep({
    nameProvided: true,
    workHistoryComplete: true,
    educationComplete: true
  }), "skills");
});

test("supports an explicitly completed empty work-history section", () => {
  assert.equal(getNextCvIntakeStep({
    nameProvided: true,
    workHistoryComplete: true
  }), "education");
});

test("does not mutate the supplied progress object", () => {
  const progress = { nameProvided: true, workHistoryComplete: true };
  const before = { ...progress };
  assert.equal(getNextCvIntakeStep(progress), "education");
  assert.deepEqual(progress, before);
});

test("rejects non-object progress", () => {
  for (const value of [null, [], "name", 3]) {
    assert.throws(() => getNextCvIntakeStep(value), /invalid shape/);
  }
});

test("rejects unknown and symbol keys", () => {
  assert.throws(() => getNextCvIntakeStep({ nameProvided: true, extra: true }), /invalid shape/);
  assert.throws(() => getNextCvIntakeStep({ [Symbol("extra")]: true }), /invalid shape/);
});

test("rejects non-boolean completion flags", () => {
  for (const value of ["true", 1, null]) {
    assert.throws(() => getNextCvIntakeStep({ nameProvided: value }), /invalid shape/);
  }
});

test("rejects accessors without executing their getters", () => {
  let getterCalls = 0;
  const progress = {};
  Object.defineProperty(progress, "nameProvided", {
    enumerable: true,
    get() {
      getterCalls += 1;
      return true;
    }
  });
  assert.throws(() => getNextCvIntakeStep(progress), /invalid shape/);
  assert.equal(getterCalls, 0);
});
