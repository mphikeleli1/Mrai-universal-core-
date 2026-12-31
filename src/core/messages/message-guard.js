import { MESSAGES } from "./message-catalogue.js";
import { checkClarification } from "./wording-rules.js";

export function guardClarification(text) {
  const checked = checkClarification(text);
  if (checked.ok) return Object.freeze({ text, replaced: false, reason: null });
  return Object.freeze({ text: MESSAGES.clarification_fallback, replaced: true, reason: checked.reason });
}
