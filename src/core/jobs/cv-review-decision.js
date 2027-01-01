import { renderPrivateCvDraft } from "./cv-draft.js";

/**
 * Record a candidate response only against the exact private draft text supplied
 * as displayed by the Core. The caller must source displayedText from the
 * Core-owned, successfully presented review message; this pure helper cannot
 * prove that a message was delivered or seen.
 */
export function evaluatePrivateCvReviewResponse(draft, response, displayedText) {
  const currentText = renderPrivateCvDraft(draft);
  if (typeof displayedText !== "string" || displayedText !== currentText) {
    throw new Error("Displayed CV text does not match the current private draft");
  }
  if (response !== "confirm_correct" && response !== "request_changes") {
    throw new TypeError("CV review response is invalid");
  }

  return Object.freeze({
    status: response === "confirm_correct"
      ? "CANDIDATE_CONFIRMED_PRIVATE"
      : "CHANGES_REQUESTED",
    response,
    reviewedText: displayedText
  });
}
