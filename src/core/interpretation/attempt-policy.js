export const ATTEMPT_SEQUENCE = Object.freeze(["primary","primary_retry","fallback"]);
const RETRYABLE = new Set(["TIMEOUT","TRANSPORT","PROVIDER_5XX","EMPTY","SCHEMA_INVALID","UNKNOWN_CAPABILITY","PROPOSE_WITHOUT_CAPABILITY","CLARIFY_WITHOUT_QUESTION"]);
export function nextAttempt({ outcome, reason, attemptIndex }) {
  if (outcome === "valid") return Object.freeze({ action: "done" });
  if (reason === "PROVIDER_4XX") return Object.freeze({ action: "fail", reason: "PROVIDER_ERROR" });
  if (!RETRYABLE.has(reason)) return Object.freeze({ action: "fail", reason: "PROVIDER_ERROR" });
  if (attemptIndex < ATTEMPT_SEQUENCE.length - 1) return Object.freeze({ action: "retry", role: ATTEMPT_SEQUENCE[attemptIndex + 1] });
  return Object.freeze({ action: "fail", reason: "ATTEMPTS_EXHAUSTED" });
}
