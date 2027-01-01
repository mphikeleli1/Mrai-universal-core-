import test from "node:test";
import assert from "node:assert/strict";
import {
  answerPrivateCvJourney,
  completePrivateCvJourneySection,
  createPrivateCvJourney,
  deletePrivateCvJourneyAnswer,
  getPrivateCvJourneyNextStep,
  pausePrivateCvJourney,
  preparePrivateCvJourneyReview,
  recordPrivateCvJourneyReview,
  resumePrivateCvJourney,
  revisePrivateCvJourney,
  startPrivateCvJourney
} from "../src/core/jobs/cv-journey.js";

function completedJourney() {
  let journey = startPrivateCvJourney(createPrivateCvJourney());
  journey = answerPrivateCvJourney(journey, "name", null, "Sam Example");
  journey = answerPrivateCvJourney(journey, "workHistory", 0, {
    role: "Shop assistant",
    description: "Helped customers and packed shelves."
  });
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = answerPrivateCvJourney(journey, "education", 0, {
    qualification: "Grade 12",
    institution: "Example School"
  });
  journey = completePrivateCvJourneySection(journey, "education");
  journey = answerPrivateCvJourney(journey, "skills", 0, {
    text: "Customer service",
    origin: "candidate"
  });
  journey = answerPrivateCvJourney(journey, "skills", 1, {
    text: "Stock control",
    origin: "suggestion",
    accepted: true
  });
  journey = answerPrivateCvJourney(journey, "skills", 2, {
    text: "Cash handling",
    origin: "suggestion",
    accepted: false
  });
  journey = completePrivateCvJourneySection(journey, "skills");
  return journey;
}
function revisedInput(description) {
  return {
    name: "Sam Example",
    workHistory: [{ role: "Shop assistant", description }],
    education: [{ qualification: "Grade 12", institution: "Example School" }],
    skills: [
      { text: "Customer service", origin: "candidate" },
      { text: "Stock control", origin: "candidate" }
    ]
  };
}

test("completes the whole candidate-controlled CV journey through private confirmation", () => {
  let journey = createPrivateCvJourney();
  assert.equal(journey.status, "NOT_STARTED");
  journey = startPrivateCvJourney(journey);
  assert.equal(journey.status, "ACTIVE");

  journey = pausePrivateCvJourney(journey);
  assert.equal(journey.status, "PAUSED");
  assert.throws(() => preparePrivateCvJourneyReview(journey), /must be ACTIVE/);
  journey = resumePrivateCvJourney(journey);

  journey = answerPrivateCvJourney(journey, "name", null, "Sam Example");
  journey = answerPrivateCvJourney(journey, "workHistory", 0, {
    role: "Shop assistant",
    description: "Helped customers and packed shelves."
  });
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = answerPrivateCvJourney(journey, "education", 0, {
    qualification: "Grade 12",
    institution: "Example School"
  });
  journey = completePrivateCvJourneySection(journey, "education");
  journey = answerPrivateCvJourney(journey, "skills", 0, {
    text: "Customer service",
    origin: "candidate"
  });
  journey = answerPrivateCvJourney(journey, "skills", 1, {
    text: "Stock control",
    origin: "suggestion",
    accepted: true
  });
  journey = answerPrivateCvJourney(journey, "skills", 2, {
    text: "Cash handling",
    origin: "suggestion",
    accepted: false
  });
  journey = completePrivateCvJourneySection(journey, "skills");

  const awaiting = preparePrivateCvJourneyReview(journey);
  assert.equal(awaiting.status, "AWAITING_CANDIDATE_REVIEW");
  assert.match(awaiting.reviewText, /Sam Example/);
  assert.match(awaiting.reviewText, /Helped customers and packed shelves/);
  assert.match(awaiting.reviewText, /Stock control/);
  assert.doesNotMatch(awaiting.reviewText, /Cash handling/);
  assert.equal(awaiting.draft.delivery, "PRIVATE_ONLY");

  assert.throws(
    () => recordPrivateCvJourneyReview(awaiting, "confirm_correct", awaiting.reviewText + " altered"),
    /Displayed CV text does not match/
  );
  const confirmed = recordPrivateCvJourneyReview(awaiting, "confirm_correct", awaiting.reviewText);
  assert.equal(confirmed.status, "CANDIDATE_CONFIRMED_PRIVATE");
  assert.equal(confirmed.reviewResponse, "confirm_correct");
  assert.equal(confirmed.reviewText, awaiting.reviewText);
  assert.equal(confirmed.revisionCount, 0);
  assert.equal(confirmed.draft.delivery, "PRIVATE_ONLY");
  assert.equal("send" in confirmed, false);
  assert.equal("submit" in confirmed, false);
});

test("supports repeated candidate-requested revisions until the candidate confirms", () => {
  let journey = preparePrivateCvJourneyReview(completedJourney());
  const firstDraft = journey.draft;
  const firstText = journey.reviewText;

  journey = recordPrivateCvJourneyReview(journey, "request_changes", firstText);
  assert.equal(journey.status, "CHANGES_REQUESTED");
  assert.equal(journey.draft, firstDraft);
  assert.throws(() => revisePrivateCvJourney(journey, revisedInput("Corrected duties.")), /explicit request_changes/);

  journey = revisePrivateCvJourney(journey, revisedInput("Assisted customers and packed shelves."));
  assert.equal(journey.status, "AWAITING_CANDIDATE_REVIEW");
  assert.equal(journey.revisionCount, 1);
  assert.notEqual(journey.draft, firstDraft);
  assert.match(journey.reviewText, /Assisted customers and packed shelves/);
  assert.match(firstText, /Helped customers and packed shelves/);

  journey = recordPrivateCvJourneyReview(journey, "request_changes", journey.reviewText);
  journey = revisePrivateCvJourney(journey, revisedInput("Served customers, replenished stock and packed shelves."));
  assert.equal(journey.revisionCount, 2);
  assert.match(journey.reviewText, /Served customers, replenished stock and packed shelves/);

  journey = recordPrivateCvJourneyReview(journey, "confirm_correct", journey.reviewText);
  assert.equal(journey.status, "CANDIDATE_CONFIRMED_PRIVATE");
  assert.equal(journey.reviewResponse, "confirm_correct");
  assert.equal(journey.revisionCount, 2);
});

test("candidate can change and delete answers before review; affected sections reopen", () => {
  let journey = startPrivateCvJourney(createPrivateCvJourney());
  journey = answerPrivateCvJourney(journey, "name", null, "Sam Example");
  journey = answerPrivateCvJourney(journey, "workHistory", 0, {
    role: "Shop assistant", description: "Old description."
  });
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = pausePrivateCvJourney(journey);
  journey = deletePrivateCvJourneyAnswer(journey, "workHistory", 0);
  assert.equal(journey.intakeSession.answers.workHistory.length, 0);
  assert.equal(journey.intakeSession.progress.workHistoryComplete, false);
  journey = resumePrivateCvJourney(journey);
  journey = answerPrivateCvJourney(journey, "workHistory", 0, {
    role: "Shop assistant", description: "Corrected description."
  });
  assert.equal(journey.intakeSession.progress.workHistoryComplete, false);
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = completePrivateCvJourneySection(journey, "education");
  journey = completePrivateCvJourneySection(journey, "skills");
  journey = preparePrivateCvJourneyReview(journey);
  assert.match(journey.reviewText, /Corrected description/);
});

test("empty sections require explicit completion and cannot be skipped", () => {
  let journey = startPrivateCvJourney(createPrivateCvJourney());
  journey = answerPrivateCvJourney(journey, "name", null, "Sam Example");
  assert.throws(() => preparePrivateCvJourneyReview(journey), /not ready/);
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = completePrivateCvJourneySection(journey, "education");
  journey = completePrivateCvJourneySection(journey, "skills");
  assert.equal(preparePrivateCvJourneyReview(journey).status, "AWAITING_CANDIDATE_REVIEW");
});

test("rejects invalid transitions and ambiguous candidate responses", () => {
  const initial = createPrivateCvJourney();
  assert.throws(() => pausePrivateCvJourney(initial), /must be ACTIVE/);
  assert.throws(() => resumePrivateCvJourney(initial), /must be PAUSED/);
  assert.throws(() => revisePrivateCvJourney(initial, revisedInput("New description.")), /must be CHANGES_REQUESTED/);
  assert.throws(() => answerPrivateCvJourney(initial, "name", null, "Sam"), /must be ACTIVE/);

  let awaiting = preparePrivateCvJourneyReview(completedJourney());
  for (const response of [undefined, null, "", "yes", "approve", true]) {
    assert.throws(
      () => recordPrivateCvJourneyReview(awaiting, response, awaiting.reviewText),
      /CV review response is invalid/
    );
  }
  awaiting = recordPrivateCvJourneyReview(awaiting, "request_changes", awaiting.reviewText);
  assert.throws(() => recordPrivateCvJourneyReview(awaiting, "confirm_correct", awaiting.reviewText),
    /must be AWAITING_CANDIDATE_REVIEW/);
});

test("preserves earlier immutable journey states and never changes the original draft", () => {
  const intake = completedJourney();
  const awaiting = preparePrivateCvJourneyReview(intake);
  const requested = recordPrivateCvJourneyReview(awaiting, "request_changes", awaiting.reviewText);
  const originalText = requested.reviewText;
  const revised = revisePrivateCvJourney(requested, revisedInput("New candidate wording."));
  assert.equal(intake.status, "ACTIVE");
  assert.equal(awaiting.status, "AWAITING_CANDIDATE_REVIEW");
  assert.equal(requested.status, "CHANGES_REQUESTED");
  assert.equal(requested.reviewText, originalText);
  assert.match(requested.reviewText, /Helped customers/);
  assert.match(revised.reviewText, /New candidate wording/);
  assert.equal(Object.isFrozen(revised), true);
  assert.equal(Object.isFrozen(revised.intakeSession), true);
  assert.equal(Object.isFrozen(revised.draft), true);
});

test("rejects unsupported sections and malformed candidate answers", () => {
  let journey = startPrivateCvJourney(createPrivateCvJourney());
  assert.throws(() => completePrivateCvJourneySection(journey, "employer", true), /section is invalid/);
  assert.throws(() => answerPrivateCvJourney(journey, "name", null, " "), /Candidate name is invalid/);
});


test("exposes stable next-stage identifiers without generating user-facing wording", () => {
  let journey = createPrivateCvJourney();
  assert.equal(getPrivateCvJourneyNextStep(journey), "start");
  journey = startPrivateCvJourney(journey);
  assert.equal(getPrivateCvJourneyNextStep(journey), "name");
  journey = answerPrivateCvJourney(journey, "name", null, "Sam Example");
  assert.equal(getPrivateCvJourneyNextStep(journey), "work_history");
  journey = completePrivateCvJourneySection(journey, "workHistory");
  assert.equal(getPrivateCvJourneyNextStep(journey), "education");
  journey = completePrivateCvJourneySection(journey, "education");
  assert.equal(getPrivateCvJourneyNextStep(journey), "skills");
  journey = completePrivateCvJourneySection(journey, "skills");
  assert.equal(getPrivateCvJourneyNextStep(journey), "review");
  journey = preparePrivateCvJourneyReview(journey);
  assert.equal(getPrivateCvJourneyNextStep(journey), "candidate_review");
  journey = recordPrivateCvJourneyReview(journey, "request_changes", journey.reviewText);
  assert.equal(getPrivateCvJourneyNextStep(journey), "revision");
  journey = revisePrivateCvJourney(journey, revisedInput("Candidate's revised statement."));
  assert.equal(getPrivateCvJourneyNextStep(journey), "candidate_review");
  journey = recordPrivateCvJourneyReview(journey, "confirm_correct", journey.reviewText);
  assert.equal(getPrivateCvJourneyNextStep(journey), "complete");
});
