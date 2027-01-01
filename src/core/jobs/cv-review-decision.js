import { renderPrivateCvDraft } from "./cv-draft.js";

/**
 * Interpret the candidate's explicit response to the exact private CV draft
 * shown for review. This is an in-memory result only: confirmation does not
 * authorise an application, sending, storage, or any external action.
 */
export function evaluatePrivateCvReviewResponse(draft, response) {
  const reviewedText = renderPrivateCvDraft(draft);
  if (response !== "confirm_correct" && response !== "request_changes") {
    throw new TypeError("CV review response is invalid");
  }

  return Object.freeze({
    status: response === "confirm_correct"
      ? "CANDIDATE_CONFIRMED_PRIVATE"
      : "CHANGES_REQUESTED",
    response,
    reviewedText
  });
}
