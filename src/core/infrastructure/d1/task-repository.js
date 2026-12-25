import { canTransition } from "../../tasks/task-state.js";

const LEGACY_STATUS = Object.freeze({
  RECEIVED: "received", CLARIFYING: "clarifying", READY_FOR_REVIEW: "proposed",
  AWAITING_APPROVAL: "proposed", APPROVED: "approved", EXECUTING: "executing",
  PAUSED: "proposed", OUTCOME_UNKNOWN: "failed", FAILED_RETRYABLE: "failed",
  NEEDS_HUMAN: "failed", COMPLETED: "completed", REJECTED: "cancelled",
  FAILED_FINAL: "failed", CANCELLED: "cancelled", EXPIRED: "cancelled"
});
const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);

export function createD1TaskRepository(db) {
  if (!db?.prepare || !db?.batch) throw new TypeError("D1 binding with batch support required");
  return {
    async transition(input) {
      const { taskId, ownerUserId, expectedVersion, expectedHeadHash = null, from, to,
        transitionId, occurredAt, actor, payload = {}, nextHeadHash, approvalId = null } = input ?? {};
      if (!taskId || !ownerUserId || !transitionId || !actor || !nextHeadHash ||
          !Number.isInteger(expectedVersion) || expectedVersion < 1 ||
          !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/.test(occurredAt ?? "") ||
          !canTransition(from, to)) {
        throw Object.assign(new Error("Transition input is invalid"), { code: "INVALID_TRANSITION_INPUT" });
      }
      const eventPayload = JSON.stringify(payload);
      const update = db.prepare(`
        UPDATE core_tasks
        SET lifecycle_status = ?, version = version + 1, updated_at = ?,
            last_transition_id = ?, head_hash = ?
        WHERE task_id = ? AND owner_user_id = ? AND version = ?
          AND lifecycle_status = ?
          AND COALESCE(head_hash, '') = COALESCE(?, '')
          AND EXISTS (
            SELECT 1 FROM allowed_transitions
            WHERE from_state = ? AND to_state = ?
          )
          AND (? IS NULL OR EXISTS (
            SELECT 1 FROM approvals a
            WHERE a.approval_id = ? AND a.task_id = core_tasks.task_id
              AND a.owner_user_id = core_tasks.owner_user_id
              AND a.status = 'approved' AND a.plan_hash = core_tasks.plan_hash
              AND a.expires_at > ?
          ))
          AND (? <> 'FAILED_RETRYABLE' OR ? <> 'OUTCOME_UNKNOWN' OR EXISTS (
            SELECT 1 FROM reconciliation_records r
            WHERE r.task_id = core_tasks.task_id AND r.outcome = 'NOT_OCCURRED'
          ))
      `).bind(to, occurredAt, transitionId, nextHeadHash, taskId, ownerUserId,
        expectedVersion, from, expectedHeadHash, from, to, approvalId, approvalId,
        occurredAt, to, from);
      const insert = db.prepare(`
        INSERT INTO core_task_events
          (event_id, task_id, event_type, occurred_at, payload_json, integrity_hash,
           sequence_no, actor, previous_hash, transition_id)
        SELECT ?, t.task_id, ?, ?, ?, ?, t.version, ?, ?, ?
        FROM core_tasks t
        WHERE t.task_id = ? AND t.owner_user_id = ?
          AND t.version = ? AND t.last_transition_id = ? AND t.head_hash = ?
          AND NOT EXISTS (SELECT 1 FROM core_task_events e WHERE e.transition_id = ?)
      `).bind(transitionId, `TASK_${to}`, occurredAt, eventPayload, nextHeadHash,
        actor, expectedHeadHash, transitionId, taskId, ownerUserId, expectedVersion + 1,
        transitionId, nextHeadHash, transitionId);
      const results = await db.batch([update, insert]);
      const updated = changes(results?.[0]);
      const recorded = changes(results?.[1]);
      if (updated === 1 && recorded === 1) return { status: "applied", version: expectedVersion + 1, transitionId };
      if (updated === 0 && recorded === 0) {
        const replay = await db.prepare(
          "SELECT task_id FROM core_task_events WHERE transition_id = ?"
        ).bind(transitionId).first();
        if (replay) return { status: "already_applied", transitionId };
        throw Object.assign(new Error("Task is stale or transition is not permitted"), { code: "STALE_OR_ILLEGAL_TRANSITION" });
      }
      throw Object.assign(new Error("Atomic transition returned an impossible mixed result"), {
        code: "ATOMIC_TRANSITION_AMBIGUOUS", updated, recorded
      });
    }
  };
}
