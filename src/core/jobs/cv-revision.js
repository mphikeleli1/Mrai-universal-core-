import { buildPrivateCvDraft, renderPrivateCvDraft } from "./cv-draft.js";

/**
 * Prepare a replacement private CV draft after the candidate explicitly
 * requests changes. The caller supplies the candidate's revised answers.
 * This helper does not mutate the prior draft or authorise any external action.
 */
export function preparePrivateCvRevision(currentDraft, response, revisedInput) {
  renderPrivateCvDraft(currentDraft);
  if (response !== "request_changes") {
    throw new TypeError("A CV revision requires an explicit request_changes response");
  }

  const draft = buildPrivateCvDraft(revisedInput);
  const renderedText = renderPrivateCvDraft(draft);
  return Object.freeze({
    status: "AWAITING_CANDIDATE_REVIEW",
    draft,
    renderedText
  });
}
