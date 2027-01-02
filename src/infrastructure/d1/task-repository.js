import { canTransition } from "../../core/tasks/task-state.js";
import { taskEventPayloadContract } from "../../core/contracts/index.js";

const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isUtcTimestamp = value => typeof value === "string" && UTC_MILLIS.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
const mapTask = row => row && ({
  taskId: row.task_id, ownerUserId: row.owner_user_id, status: row.lifecycle_status,
  createdAt: row.created_at, updatedAt: row.updated_at, version: row.version,
  planHash: row.plan_hash, headHash: row.head_hash, lastTransitionId: row.last_transition_id
});

export function createD1TaskRepository(db, { now = () => new Date() } = {}) {
  if (!db?.prepare || !db?.batch) throw new TypeError("D1 binding with batch support required");
  return {
    prepareCreate(task) {
      if (!task?.taskId || !task.ownerUserId || !isUtcTimestamp(task.createdAt) ||
          !isUtcTimestamp(task.updatedAt) || task.version !== 1) throw new TypeError("Invalid task");
      const statements = [db.prepare(`
        INSERT INTO core_tasks(task_id,lifecycle_status,created_at,updated_at,version,owner_user_id,plan_hash)
        VALUES(?,?,?,?,?,?,?)
      `).bind(task.taskId, "RECEIVED", task.createdAt, task.updatedAt,
        task.version, task.ownerUserId, task.planHash ?? null)];
      return Object.freeze({
        statements:Object.freeze(statements), count:statements.length,
        interpret(results) {
          if (!Array.isArray(results) || results.length !== statements.length) {
            throw new TypeError("Task creation result slice is invalid");
          }
          return task;
        }
      });
    },
    async create(task) {
      const prepared = this.prepareCreate(task);
      return prepared.interpret(await db.batch(prepared.statements));
    },
    async get(taskId, ownerUserId) {
      return mapTask(await db.prepare("SELECT * FROM core_tasks WHERE task_id=? AND owner_user_id=?")
        .bind(taskId, ownerUserId).first());
    },
    async latestHash(taskId) {
      const row = await db.prepare("SELECT head_hash FROM core_tasks WHERE task_id=?")
        .bind(taskId).first();
      return row?.head_hash ?? null;
    },
    async findTransition(transitionId, taskId) {
      const row = await db.prepare(`SELECT event_id,task_id,event_type,occurred_at,payload_json,
        integrity_hash,sequence_no,actor,previous_hash,transition_id
        FROM core_task_events WHERE transition_id=? AND task_id=?`)
        .bind(transitionId, taskId).first();
      return row && {
        eventId:row.event_id,taskId:row.task_id,eventType:row.event_type,
        occurredAt:row.occurred_at,payload:JSON.parse(row.payload_json),
        integrityHash:row.integrity_hash,sequenceNo:row.sequence_no,
        actor:row.actor,previousHash:row.previous_hash,transitionId:row.transition_id
      };
    },
    async listEvents(taskId) {
      const result = await db.prepare(`
        SELECT * FROM core_task_events WHERE task_id=? AND sequence_no IS NOT NULL ORDER BY sequence_no
      `).bind(taskId).all();
      return (result.results ?? []).map(row => ({
        eventId: row.event_id, taskId: row.task_id, eventType: row.event_type,
        occurredAt: row.occurred_at, actor: row.actor, payload: JSON.parse(row.payload_json),
        integrityHash: row.integrity_hash, previousHash: row.previous_hash,
        sequenceNo: row.sequence_no, transitionId: row.transition_id
      }));
    },
    prepareTransition(input) {
      const { taskId, ownerUserId, expectedVersion, expectedHeadHash = null, from, to,
        transitionId, occurredAt, actor, payload = {}, nextHeadHash, planHash,
        approval = null } = input ?? {};
      const safePayload = taskEventPayloadContract(payload);
      if (!taskId || !ownerUserId || !transitionId || !actor || !nextHeadHash ||
          !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
          !isUtcTimestamp(occurredAt) || !canTransition(from, to)) {
        throw Object.assign(new Error("Transition input is invalid"), { code: "INVALID_TRANSITION_INPUT" });
      }
      const authorizationAt = new Date(now()).toISOString();
      const decision = from === "AWAITING_APPROVAL" && ["APPROVED", "REJECTED"].includes(to);
      const executing = from === "APPROVED" && to === "EXECUTING";
      if ((decision || executing) && (!approval?.approvalId || !approval?.planHash || !approval?.requestNonce)) {
        throw Object.assign(new Error("Approval evidence is required"), { code: "APPROVAL_REQUIRED" });
      }
      if ((decision || executing) && approval.planHash !== planHash) {
        throw Object.assign(new Error("Approval is bound to a different plan hash"), { code: "PLAN_CHANGED" });
      }

      const statements = [];
      let decisionIndex = null;
      let pauseIndex = null;
      if (decision) {
        decisionIndex = statements.length;
        statements.push(db.prepare(`
          UPDATE approvals SET status=?, decided_at=?, transition_id=?
          WHERE approval_id=? AND task_id=? AND owner_user_id=? AND plan_hash=?
            AND request_nonce=? AND status='pending' AND expires_at>?
            AND NOT EXISTS (SELECT 1 FROM core_task_events e WHERE e.transition_id=?)
            AND EXISTS (SELECT 1 FROM core_tasks t WHERE t.task_id=approvals.task_id
              AND t.owner_user_id=approvals.owner_user_id AND t.version=?
              AND t.plan_hash=approvals.plan_hash AND t.lifecycle_status='AWAITING_APPROVAL'
              AND COALESCE(t.head_hash,'')=COALESCE(?, '')
              AND EXISTS (SELECT 1 FROM allowed_transitions
                WHERE from_state='AWAITING_APPROVAL' AND to_state=?))
        `).bind(to === "APPROVED" ? "approved" : "rejected", occurredAt, transitionId,
          approval.approvalId, taskId, ownerUserId, approval.planHash, approval.requestNonce,
          authorizationAt, transitionId, expectedVersion, expectedHeadHash, to));
      }
      const pause = to === "PAUSED" && ["AWAITING_APPROVAL", "APPROVED"].includes(from);
      if (pause) {
        pauseIndex = statements.length;
        statements.push(db.prepare(`
          UPDATE approvals SET status='superseded', decided_at=?
          WHERE task_id=? AND owner_user_id=? AND status IN ('pending','approved')
            AND EXISTS (SELECT 1 FROM core_tasks t WHERE t.task_id=approvals.task_id
              AND t.owner_user_id=approvals.owner_user_id AND t.version=?
              AND t.lifecycle_status=? AND COALESCE(t.head_hash,'')=COALESCE(?, '')
              AND EXISTS (SELECT 1 FROM allowed_transitions
                WHERE from_state=? AND to_state='PAUSED')
            AND NOT EXISTS (SELECT 1 FROM core_task_events e WHERE e.transition_id=?))
        `).bind(occurredAt, taskId, ownerUserId, expectedVersion, from,
          expectedHeadHash, from, transitionId));
      }

      const update = db.prepare(`
        UPDATE core_tasks
        SET lifecycle_status=?, version=version+1, updated_at=?,
            last_transition_id=?, head_hash=?, plan_hash=?
        WHERE task_id=? AND owner_user_id=? AND version=? AND lifecycle_status=?
          AND COALESCE(head_hash,'')=COALESCE(?,'')
          AND EXISTS (SELECT 1 FROM allowed_transitions WHERE from_state=? AND to_state=?)
          AND NOT EXISTS (SELECT 1 FROM core_task_events e WHERE e.transition_id=?)
          AND (? <> 'APPROVED' OR ? <> 'AWAITING_APPROVAL' OR EXISTS (
            SELECT 1 FROM approvals a WHERE a.approval_id=? AND a.task_id=core_tasks.task_id
              AND a.owner_user_id=core_tasks.owner_user_id AND a.status='approved'
              AND a.transition_id=? AND a.plan_hash=core_tasks.plan_hash
          ))
          AND (? <> 'REJECTED' OR ? <> 'AWAITING_APPROVAL' OR EXISTS (
            SELECT 1 FROM approvals a WHERE a.approval_id=? AND a.task_id=core_tasks.task_id
              AND a.owner_user_id=core_tasks.owner_user_id AND a.status='rejected'
              AND a.transition_id=?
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
          AND (NOT (?='PAUSED' AND lifecycle_status IN ('AWAITING_APPROVAL','APPROVED')) OR EXISTS (
            SELECT 1 FROM approvals a WHERE a.task_id=core_tasks.task_id
              AND a.owner_user_id=core_tasks.owner_user_id AND a.status='superseded'
              AND a.decided_at=?
          ))
      `).bind(to, occurredAt, transitionId, nextHeadHash, planHash ?? null,
        taskId, ownerUserId, expectedVersion, from, expectedHeadHash, from, to, transitionId,
        to, from, approval?.approvalId ?? null, transitionId,
        to, from, approval?.approvalId ?? null, transitionId,
        to, from, approval?.approvalId ?? null, approval?.requestNonce ?? null, authorizationAt,
        to, from, to, occurredAt);
      statements.push(update);

      const insert = db.prepare(`
        INSERT INTO core_task_events
          (event_id,task_id,event_type,occurred_at,payload_json,integrity_hash,
           sequence_no,actor,previous_hash,transition_id)
        SELECT ?,t.task_id,?,?,?, ?,t.version,?,?,?
        FROM core_tasks t
        WHERE t.task_id=? AND t.owner_user_id=? AND t.version=?
          AND t.last_transition_id=? AND t.head_hash=?
          AND NOT EXISTS (SELECT 1 FROM core_task_events e WHERE e.transition_id=?)
      `).bind(transitionId, `TASK_${to}`, occurredAt, JSON.stringify(safePayload),
        nextHeadHash, actor, expectedHeadHash, transitionId, taskId, ownerUserId,
        expectedVersion + 1, transitionId, nextHeadHash, transitionId);
      statements.push(insert);

      const count = statements.length;
      return Object.freeze({
        statements:Object.freeze(statements), count,
        async interpret(results) {
          if (!Array.isArray(results) || results.length !== count) {
            throw new TypeError("Task transition result slice is invalid");
          }
          const updateIndex = count - 2;
          const eventIndex = count - 1;
          const updated = changes(results[updateIndex]);
          const recorded = changes(results[eventIndex]);
          const approvalChanges = decisionIndex === null ? null : changes(results[decisionIndex]);
          const pauseChanges = pauseIndex === null ? null : changes(results[pauseIndex]);
          if ((!decision || approvalChanges === 1) && (!pause || pauseChanges === 1) && updated === 1 && recorded === 1) {
            return { status: "applied", version: expectedVersion + 1, transitionId };
          }
          if (updated === 0 && recorded === 0 &&
              (!decision || approvalChanges === 0) && (!pause || pauseChanges === 0)) {
            const replay = await db.prepare(`SELECT task_id FROM core_task_events
              WHERE transition_id=? AND task_id=? AND event_type=? AND sequence_no=? AND integrity_hash=?`)
              .bind(transitionId, taskId, `TASK_${to}`, expectedVersion + 1, nextHeadHash).first();
            if (replay) return { status: "already_applied", transitionId };
            throw Object.assign(new Error("Task is stale, approval is invalid, or transition is not permitted"), {
              code: "STALE_OR_ILLEGAL_TRANSITION"
            });
          }
          throw Object.assign(new Error("Atomic transition returned an impossible mixed result"), {
            code: "ATOMIC_TRANSITION_AMBIGUOUS", approvalChanges, pauseChanges, updated, recorded
          });
        }
      });
    },
    async transition(input) {
      const prepared = this.prepareTransition(input);
      return prepared.interpret(await db.batch(prepared.statements));
    }
  };
}
