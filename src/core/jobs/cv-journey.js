import {
  changeCvIntakeAnswer,
  createCvIntakeSession,
  getNextCvIntakeJourneyStep,
  deleteCvIntakeAnswer,
  isCvIntakeReadyForReview,
  pauseCvIntakeSession,
  resumeCvIntakeSession,
  setCvIntakeSectionComplete,
  startCvIntakeSession
} from "./cv-intake-controls.js";
import { preparePrivateCvIntakeReview } from "./cv-intake-review.js";
import { renderPrivateCvDraft } from "./cv-draft.js";
import { evaluatePrivateCvReviewResponse } from "./cv-review-decision.js";
import { preparePrivateCvRevision } from "./cv-revision.js";

const STATUSES = Object.freeze([
  "NOT_STARTED",
  "ACTIVE",
  "PAUSED",
  "AWAITING_CANDIDATE_REVIEW",
  "CHANGES_REQUESTED",
  "CANDIDATE_CONFIRMED_PRIVATE"
]);
const SECTIONS = Object.freeze(["workHistory", "education", "skills"]);

function freeze(state) {
  return Object.freeze(state);
}
function assertJourney(journey) {
  if (!journey || typeof journey !== "object" || Array.isArray(journey)) {
    throw new TypeError("CV journey has an invalid shape");
  }
  const proto = Object.getPrototypeOf(journey);
  if (proto !== Object.prototype && proto !== null) throw new TypeError("CV journey has an invalid shape");
  const keys = ["version", "status", "intakeSession", "draft", "reviewText", "revisionCount", "reviewResponse"];
  for (const key of Reflect.ownKeys(journey)) {
    const d = Object.getOwnPropertyDescriptor(journey, key);
    if (typeof key !== "string" || !keys.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError("CV journey has an invalid shape");
  }
  if (journey.version !== 1 || !STATUSES.includes(journey.status) ||
      !Number.isSafeInteger(journey.revisionCount) || journey.revisionCount < 0 ||
      !(journey.reviewText === null || typeof journey.reviewText === "string") ||
      !(journey.reviewResponse === null || ["confirm_correct", "request_changes"].includes(journey.reviewResponse))) {
    throw new TypeError("CV journey has an invalid state");
  }
  const intakeStep = getNextCvIntakeJourneyStep(journey.intakeSession);
  if (journey.status === "NOT_STARTED" && intakeStep !== "start") throw new TypeError("CV journey has an inconsistent intake stage");
  if (journey.status === "ACTIVE" && (journey.intakeSession.status !== "ACTIVE" || !journey.intakeSession.started)) throw new TypeError("CV journey has an inconsistent active intake");
  if (journey.status === "PAUSED" && (journey.intakeSession.status !== "PAUSED" || !journey.intakeSession.started)) throw new TypeError("CV journey has an inconsistent paused intake");
  if (journey.status === "NOT_STARTED" || journey.status === "ACTIVE" || journey.status === "PAUSED") {
    if (journey.draft !== null || journey.reviewText !== null || journey.reviewResponse !== null) {
      throw new TypeError("CV journey has inconsistent draft state");
    }
  } else {
    const rendered = renderPrivateCvDraft(journey.draft);
    if (typeof journey.reviewText !== "string" || journey.reviewText !== rendered) {
      throw new TypeError("CV journey review text does not match its draft");
    }
  }
  if (journey.status === "AWAITING_CANDIDATE_REVIEW" && journey.reviewResponse !== null) {
    throw new TypeError("CV journey has an inconsistent review response");
  }
  if (journey.status === "CHANGES_REQUESTED" && journey.reviewResponse !== "request_changes") {
    throw new TypeError("CV journey has an inconsistent change request");
  }
  if (journey.status === "CANDIDATE_CONFIRMED_PRIVATE" && journey.reviewResponse !== "confirm_correct") {
    throw new TypeError("CV journey has an inconsistent confirmation");
  }
  return journey;
}
function next(journey, changes) {
  return freeze({ ...journey, ...changes });
}
function requireStatus(journey, expected) {
  assertJourney(journey);
  if (journey.status !== expected) throw new Error("CV journey must be " + expected);
}
function requireActive(journey) {
  requireStatus(journey, "ACTIVE");
}

export function createPrivateCvJourney() {
  return freeze({
    version: 1,
    status: "NOT_STARTED",
    intakeSession: createCvIntakeSession(),
    draft: null,
    reviewText: null,
    revisionCount: 0,
    reviewResponse: null
  });
}

/** Return the next stable journey stage; wording and prompts remain Core-owned. */
export function getPrivateCvJourneyNextStep(journey) {
  assertJourney(journey);
  if (journey.status === "NOT_STARTED") return "start";
  if (journey.status === "PAUSED") return "paused";
  if (journey.status === "AWAITING_CANDIDATE_REVIEW") return "candidate_review";
  if (journey.status === "CHANGES_REQUESTED") return "revision";
  if (journey.status === "CANDIDATE_CONFIRMED_PRIVATE") return "complete";
  return getNextCvIntakeJourneyStep(journey.intakeSession);
}

export function startPrivateCvJourney(journey) {
  requireStatus(journey, "NOT_STARTED");
  return next(journey, {
    status: "ACTIVE",
    intakeSession: startCvIntakeSession(journey.intakeSession)
  });
}

export function pausePrivateCvJourney(journey) {
  requireActive(journey);
  return next(journey, {
    status: "PAUSED",
    intakeSession: pauseCvIntakeSession(journey.intakeSession)
  });
}

export function resumePrivateCvJourney(journey) {
  requireStatus(journey, "PAUSED");
  return next(journey, {
    status: "ACTIVE",
    intakeSession: resumeCvIntakeSession(journey.intakeSession)
  });
}

export function answerPrivateCvJourney(journey, section, index, answer) {
  requireActive(journey);
  return next(journey, {
    intakeSession: changeCvIntakeAnswer(journey.intakeSession, section, index, answer)
  });
}

export function deletePrivateCvJourneyAnswer(journey, section, index = null) {
  assertJourney(journey);
  if (journey.status !== "ACTIVE" && journey.status !== "PAUSED") {
    throw new Error("CV answers cannot be deleted in this state");
  }
  return next(journey, {
    intakeSession: deleteCvIntakeAnswer(journey.intakeSession, section, index)
  });
}

export function completePrivateCvJourneySection(journey, section, complete = true) {
  requireActive(journey);
  if (!SECTIONS.includes(section)) throw new TypeError("CV section is invalid");
  return next(journey, {
    intakeSession: setCvIntakeSectionComplete(journey.intakeSession, section, complete)
  });
}

export function preparePrivateCvJourneyReview(journey) {
  requireActive(journey);
  if (!isCvIntakeReadyForReview(journey.intakeSession)) {
    throw new Error("CV journey is not ready for candidate review");
  }
  const prepared = preparePrivateCvIntakeReview(journey.intakeSession);
  return next(journey, {
    status: "AWAITING_CANDIDATE_REVIEW",
    draft: prepared.draft,
    reviewText: prepared.renderedText,
    reviewResponse: null
  });
}

/**
 * The caller must supply the exact Core-owned text successfully presented to
 * the candidate. This helper cannot prove delivery or that it was seen.
 */
export function recordPrivateCvJourneyReview(journey, response, displayedText) {
  requireStatus(journey, "AWAITING_CANDIDATE_REVIEW");
  const decision = evaluatePrivateCvReviewResponse(journey.draft, response, displayedText);
  return next(journey, {
    status: response === "confirm_correct" ? "CANDIDATE_CONFIRMED_PRIVATE" : "CHANGES_REQUESTED",
    reviewText: decision.reviewedText,
    reviewResponse: decision.response
  });
}

/** Prepare another private draft from revised candidate answers after changes were requested. */
export function revisePrivateCvJourney(journey, revisedCandidateInput) {
  requireStatus(journey, "CHANGES_REQUESTED");
  const prepared = preparePrivateCvRevision(journey.draft, journey.reviewResponse, revisedCandidateInput);
  return next(journey, {
    status: "AWAITING_CANDIDATE_REVIEW",
    draft: prepared.draft,
    reviewText: prepared.renderedText,
    revisionCount: journey.revisionCount + 1,
    reviewResponse: null
  });
}
