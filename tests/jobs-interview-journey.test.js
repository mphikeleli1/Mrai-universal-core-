import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInterviewPracticeGuide, completeInterviewPreparationJourney,
  createInterviewPreparationJourney, getInterviewPreparationProgress,
  getInterviewQuestionSet, markInterviewAnswerPractised, pauseInterviewPreparationJourney,
  recordInterviewAnswer, reopenInterviewQuestion, resumeInterviewPreparationJourney,
  reviseInterviewAnswer, skipInterviewQuestion, startInterviewPreparationJourney
} from "../src/core/jobs/interview-journey.js";

function started() {
  return startInterviewPreparationJourney(createInterviewPreparationJourney(), {
    role: "Retail assistant", interviewFormat: "in_person", context: "Entry-level position"
  });
}
function finishAllExceptFirst(journey) {
  for (const q of getInterviewQuestionSet().slice(1)) {
    journey = recordInterviewAnswer(journey, q.id, "A truthful example relevant to the role.");
    journey = markInterviewAnswerPractised(journey, q.id);
  }
  return journey;
}

test("starts with candidate-controlled role and interview context", () => {
  const initial = createInterviewPreparationJourney();
  assert.equal(initial.status, "NOT_STARTED");
  const active = started();
  assert.equal(active.role, "Retail assistant");
  assert.equal(active.interviewFormat, "in_person");
  assert.equal(active.status, "ACTIVE");
  assert.ok(Object.isFrozen(active));
  assert.throws(() => startInterviewPreparationJourney(active, { role: "Other" }), /must be NOT_STARTED/);
});
test("pause and resume preserve candidate preparation", () => {
  const active = started();
  const paused = pauseInterviewPreparationJourney(active);
  assert.equal(paused.status, "PAUSED");
  assert.equal(resumeInterviewPreparationJourney(paused).status, "ACTIVE");
  assert.throws(() => completeInterviewPreparationJourney(paused), /must be ACTIVE/);
});
test("records, revises and practises an answer while preserving earlier attempts", () => {
  let journey = started();
  journey = recordInterviewAnswer(journey, "introduction", "I have customer service experience.");
  journey = reviseInterviewAnswer(journey, "introduction", "I have customer service experience from a retail placement.");
  assert.equal(journey.answers.introduction.attempts[0], "I have customer service experience.");
  journey = markInterviewAnswerPractised(journey, "introduction");
  assert.equal(journey.answers.introduction.status, "PRACTISED");
  journey = reviseInterviewAnswer(journey, "introduction", "Updated answer after practice");
  assert.equal(journey.answers.introduction.status, "READY");
});
test("does not silently overwrite an existing answer", () => {
  let journey = recordInterviewAnswer(started(), "introduction", "Original candidate wording.");
  assert.throws(
    () => recordInterviewAnswer(journey, "introduction", "Replacement wording."),
    /use reviseInterviewAnswer/
  );
  assert.equal(journey.answers.introduction.response, "Original candidate wording.");
  journey = reviseInterviewAnswer(journey, "introduction", "Explicitly revised wording.");
  assert.equal(journey.answers.introduction.attempts[0], "Original candidate wording.");
  assert.equal(journey.answers.introduction.response, "Explicitly revised wording.");
});
test("allows explicit skip and reopening before completion", () => {
  let journey = started();
  journey = skipInterviewQuestion(journey, "introduction");
  assert.equal(journey.answers.introduction.status, "SKIPPED");
  journey = reopenInterviewQuestion(journey, "introduction");
  assert.equal(journey.answers.introduction, undefined);
  assert.throws(() => reopenInterviewQuestion(journey, "introduction"), /Only a skipped/);
});
test("progress counts practised, skipped and remaining questions", () => {
  let journey = started();
  journey = recordInterviewAnswer(journey, "introduction", "A real introduction.");
  journey = markInterviewAnswerPractised(journey, "introduction");
  journey = skipInterviewQuestion(journey, "motivation");
  assert.deepEqual(getInterviewPreparationProgress(journey), { total: 8, practised: 1, skipped: 1, remaining: 6 });
});
test("completion requires every question to be practised or explicitly skipped", () => {
  let journey = finishAllExceptFirst(started());
  assert.throws(() => completeInterviewPreparationJourney(journey), /Every interview question/);
  journey = recordInterviewAnswer(journey, "introduction", "A real introduction.");
  journey = markInterviewAnswerPractised(journey, "introduction");
  journey = completeInterviewPreparationJourney(journey);
  assert.equal(journey.status, "COMPLETED");
});
test("practice guide contains only candidate answers and fixed general guidance", () => {
  let journey = finishAllExceptFirst(started());
  journey = recordInterviewAnswer(journey, "introduction", "I enjoy helping customers.");
  journey = markInterviewAnswerPractised(journey, "introduction");
  journey = completeInterviewPreparationJourney(journey);
  const guide = buildInterviewPracticeGuide(journey);
  assert.equal(guide.delivery, "PRIVATE_PRACTICE_ONLY");
  assert.equal(guide.questions[0].response, "I enjoy helping customers.");
  assert.match(guide.guidance[1], /situation, your action and the outcome/);
  assert.throws(() => buildInterviewPracticeGuide(started()), /must be COMPLETED/);
});
test("rejects invalid questions, empty answers, invalid setup and excessive revisions", () => {
  const active = started();
  assert.throws(() => recordInterviewAnswer(active, "invented", "Answer"), /question is invalid/);
  assert.throws(() => recordInterviewAnswer(active, "introduction", " "), /is invalid/);
  assert.throws(() => startInterviewPreparationJourney(createInterviewPreparationJourney(), { role: " ", interviewFormat: "fax" }), /format is invalid/);
  let journey = recordInterviewAnswer(active, "introduction", "Attempt 0");
  for (let i = 1; i <= 10; i += 1) journey = reviseInterviewAnswer(journey, "introduction", "Attempt " + i);
  assert.throws(() => reviseInterviewAnswer(journey, "introduction", "Attempt 10"), /limit reached/);
});
test("completed journey is immutable and cannot be changed", () => {
  let journey = finishAllExceptFirst(started());
  journey = recordInterviewAnswer(journey, "introduction", "A real introduction.");
  journey = markInterviewAnswerPractised(journey, "introduction");
  journey = completeInterviewPreparationJourney(journey);
  assert.throws(() => recordInterviewAnswer(journey, "introduction", "Changed"), /must be ACTIVE/);
  assert.equal(journey.status, "COMPLETED");
});
