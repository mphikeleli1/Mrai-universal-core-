import { buildPrivateCvDraft, renderPrivateCvDraft } from "./cv-draft.js";
import { isCvIntakeReadyForReview } from "./cv-intake-controls.js";

/**
 * Prepare a completed synthetic CV intake session for private candidate review.
 *
 * This is an in-memory bridge only. It does not persist, log, send, upload,
 * approve, match, or submit the draft.
 */
export function preparePrivateCvIntakeReview(session) {
  if (!isCvIntakeReadyForReview(session)) {
    throw new Error("CV intake is not ready for candidate review");
  }

  const draft = buildPrivateCvDraft({
    name: session.answers.name,
    workHistory: session.answers.workHistory,
    education: session.answers.education,
    skills: session.answers.skills
  });

  return Object.freeze({
    draft,
    renderedText: renderPrivateCvDraft(draft)
  });
}
