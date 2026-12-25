export const TRANSITIONS = Object.freeze({
  RECEIVED: ["CLARIFYING", "READY_FOR_REVIEW", "CANCELLED"],
  CLARIFYING: ["CLARIFYING", "READY_FOR_REVIEW", "PAUSED", "CANCELLED", "EXPIRED"],
  READY_FOR_REVIEW: ["AWAITING_APPROVAL", "CLARIFYING", "PAUSED", "CANCELLED", "EXPIRED"],
  AWAITING_APPROVAL: ["APPROVED", "REJECTED", "READY_FOR_REVIEW", "PAUSED", "CANCELLED", "EXPIRED"],
  APPROVED: ["EXECUTING", "READY_FOR_REVIEW", "PAUSED", "CANCELLED", "EXPIRED"],
  EXECUTING: ["COMPLETED", "OUTCOME_UNKNOWN", "FAILED_RETRYABLE", "FAILED_FINAL", "NEEDS_HUMAN"],
  PAUSED: ["CLARIFYING", "READY_FOR_REVIEW", "CANCELLED", "EXPIRED"],
  OUTCOME_UNKNOWN: ["COMPLETED", "FAILED_RETRYABLE", "FAILED_FINAL", "NEEDS_HUMAN"],
  FAILED_RETRYABLE: ["EXECUTING", "NEEDS_HUMAN", "FAILED_FINAL", "CANCELLED"],
  NEEDS_HUMAN: ["COMPLETED", "FAILED_RETRYABLE", "FAILED_FINAL", "CANCELLED"],
  COMPLETED: [], REJECTED: [], FAILED_FINAL: [], CANCELLED: [], EXPIRED: []
});
export const TERMINAL_STATES = Object.freeze(["COMPLETED", "REJECTED", "FAILED_FINAL", "CANCELLED", "EXPIRED"]);
export function canTransition(from, to) { return Boolean(TRANSITIONS[from]?.includes(to)); }
export function assertTransition(from, to, context = {}) {
  if (!canTransition(from, to)) throw Object.assign(new Error("Task transition is not allowed"), { code: "INVALID_TRANSITION" });
  if (from === "APPROVED" && to === "EXECUTING" &&
      (!context.approvalValid || !context.currentPlanHash || context.approvalPlanHash !== context.currentPlanHash)) {
    throw Object.assign(new Error("Current approval for this exact plan is required"), { code: "APPROVAL_REQUIRED" });
  }
  if (from === "OUTCOME_UNKNOWN" && to === "FAILED_RETRYABLE" && context.reconciliationOutcome !== "NOT_OCCURRED") {
    throw Object.assign(new Error("Reconciliation must prove the action did not occur"), { code: "OUTCOME_RECONCILIATION_REQUIRED" });
  }
}
export function transitionRows() {
  return Object.entries(TRANSITIONS).flatMap(([from, destinations]) => destinations.map(to => ({ from, to })));
}
