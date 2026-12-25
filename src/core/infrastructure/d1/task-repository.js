import { canTransition } from "../../tasks/task-state.js";

const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const UTC_MILLIS = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/;

export function createD1TaskRepository(db) {
  if (!db?.prepare || !db?.batch) throw new TypeError("D1 binding with batch support required");
  return {
    async transition(input) {
      const { taskId, ownerUserId, expectedVersion, expectedHeadHash = null, from, to,
        transitionId, occurredAt, actor, payload = {}, nextHeadHash, approval = null } = input ?? {};
      if (!taskId || !ownerUserId || !transitionId || !actor || !nextHeadHash ||
          !Number.isInteger(expectedVersion) || expectedVersion < 1 ||
          !UTC_MILLIS.test(occurredAt ?? "") || !canTransition(from, to)) {
        throw Object.assign(new Error("Transition input is invalid"), { code: "INVALID_TRANSITION_INPUT" });
      }
      const requiresDecision = from === "AWAITING_APPROVAL" && to === "APPROVED";
      const requiresExistingApproval = from === "APPROVED" && to === "EXECUTING";
      if ((requiresDecision || requiresExistingApproval) && !approval) {
        throw Object.assign(new Error("Approval evidence is required"), { code: "APPROVAL_REQUIRED" });
      }

      const statements = [];
      if (requiresDecision) {
        statements.push(db.prepare(`
          UPDATE approvals SET status='approved', decided_at=?, transition_id=?
          WHERE approval_id=? AND task_id=? AND owner_user_id=? AND plan_hash=?
            AND request_nonce=? AND status='pending' AND expires_at>?
            AND EXISTS (SELECT 1 FROM core_tasks t WHERE t.task_id=approvals.task_id
              AND t.owner_user_id=approvals.owner_user_id AND t.version=?
              AND t.plan_hash=approvals.plan_hash AND t.lifecycle_status='AWAITING_APPROVAL'
              AND COALESCE(t.head_hash,'')=COALESCE(?, '')
              AND EXISTS (SELECT 1 FROM allowed_transitions
                WHERE from_state='AWAITING_APPROVAL' AND to_state='APPROVED'))
        `).bind(occurredAt, transitionId, approval.approvalId, taskId, ownerUserId,
          approval.planHash, approval.requestNonce, occurredAt, expectedVersion, expectedHeadHash));
      }

      const update = db.prepare(`
        UPDATE core_tasks
        SET lifecycle_status=?, version=version+1, updated_at=?, last_transition_id=?, head_hash=?
        WHERE task_id=? AND owner_user_id=? AND version=? AND lifecycle_status=?
          AND COALESCE(head_hash,'')=COALESCE(?,'')
          AND EXISTS (SELECT 1 FROM allowed_transitions WHERE from_state=? AND to_state=?)
          AND (? <> 'APPROVED' OR ? <> 'AWAITING_APPROVAL' OR EXISTS (
            SELECT 1 FROM approvals a WHERE a.approval_id=? AND a.task_id=core_tasks.task_id
              AND a.owner_user_id=core_tasks.owner_user_id AND a.status='approved'
              AND a.transition_id=? AND a.plan_hash=core_tasks.plan_hash
          ))
          AND (? <> 'EXECUTING' OR ? <> 'APPROVED' OR EXISTS (
            SELECT 1 FROM approvals a WHERE a.approval_id=? AND a.task_id=core_tasks.task_id
              AND a.owner_user_id=core_tasks.owner_user_id AND a.status='approved'
              AND a.plan_hash=core_tasks.plan_hash AND a.request_nonce=? AND a.expires_at>?
          ))
          AND (? <> 'FAILED_RETRYABLE' OR ? <> 'OUTCOME_UNKNOWN' OR EXISTS (
            SELECT 1 FROM reconciliation_records r WHERE r.task_id=core_tasks.task_id
              AND r.outcome='NOT_OCCURRED'
          ))
      `).bind(to, occurredAt, transitionId, nextHeadHash, taskId, ownerUserId,
        expectedVersion, from, expectedHeadHash, from, to,
        to, from, approval?.approvalId ?? null, transitionId,
        to, from, approval?.approvalId ?? null, approval?.requestNonce ?? null, occurredAt,
        to, from);
      statements.push(update);

      const insert = db.prepare(`
        INSERT INTO core_task_events
          (event_id,task_id,event_type,occurred_at,payload_json,integrity_hash,sequence_no,actor,previous_hash,transition_id)
        SELECT ?,t.task_id,?,?,?, ?,t.version,?,?,?
        FROM core_tasks t
        WHERE t.task_id=? AND t.owner_user_id=? AND t.version=?
          AND t.last_transition_id=? AND t.head_hash=?
      `).bind(transitionId, `TASK_${to}`, occurredAt, JSON.stringify(payload),
        nextHeadHash, actor, expectedHeadHash, transitionId, taskId, ownerUserId,
        expectedVersion + 1, transitionId, nextHeadHash);
      statements.push(insert);

      const results = await db.batch(statements);
      const offset = requiresDecision ? 1 : 0;
      const approvalChanges = requiresDecision ? changes(results[0]) : null;
      const updated = changes(results[offset]);
      const recorded = changes(results[offset + 1]);
      if ((!requiresDecision || approvalChanges === 1) && updated === 1 && recorded === 1) {
        return { status: "applied", version: expectedVersion + 1, transitionId };
      }
      if (updated === 0 && recorded === 0 && (!requiresDecision || approvalChanges === 0)) {
        const replay = await db.prepare("SELECT task_id FROM core_task_events WHERE transition_id=?")
          .bind(transitionId).first();
        if (replay) return { status: "already_applied", transitionId };
        throw Object.assign(new Error("Task is stale, approval is invalid, or transition is not permitted"), {
          code: "STALE_OR_ILLEGAL_TRANSITION"
        });
      }
      throw Object.assign(new Error("Atomic transition returned an impossible mixed result"), {
        code: "ATOMIC_TRANSITION_AMBIGUOUS", approvalChanges, updated, recorded
      });
    }
  };
}
