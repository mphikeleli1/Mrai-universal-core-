export const MESSAGES = Object.freeze({
  received_test: "Got your message. I haven't started anything yet.",
  unsupported_media: "I can't read voice notes or pictures yet. Please type your message.",
  clarification_fallback: "Can you tell me a bit more about what you need?",
  reply_fallback: "Sorry, I can't show that clearly right now. Send Hi to see what I can help with.",
  failure_allowance: "I can't help with that right now. Nothing was started or changed. Please try again later.",
  failure_timeout: "That took too long. Nothing was started or changed. Please try again.",
  failure_understand: "I couldn't understand your message. Nothing was started or changed. Please try again, in fewer words.",
  failure_expired: "I couldn't answer in time. Nothing was started or changed. Please send your message again.",
  failure_service: "Something went wrong on my side. Nothing was started or changed. Please try again.",
  failure_unreadable: "I couldn't read your message. Nothing was started or changed. Please send it again.",
  failure_deferred: "I couldn't answer just now. Nothing was started or changed. Please send your message again."
});

const FAILURE_BY_REASON = Object.freeze({
  ALLOWANCE_EXHAUSTED: "failure_allowance",
  JOB_EXPIRED: "failure_expired",
  ATTEMPTS_EXHAUSTED: "failure_understand",
  PROVIDER_TIMEOUT: "failure_timeout",
  PROVIDER_ERROR: "failure_service",
  PAYLOAD_INVALID: "failure_unreadable"
});

export function failureMessage(reason) {
  return MESSAGES[FAILURE_BY_REASON[reason] || "failure_service"];
}
