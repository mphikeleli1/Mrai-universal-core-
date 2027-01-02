import { assertTransition } from "./task-state.js";
import { sha256Hex } from "../security/canonical-json.js";
import { utcTimestamp } from "../ports/index.js";
import { assertUtcTimestamp, taskEventPayloadContract } from "../contracts/index.js";

export function createTaskService({ repository, clock, idGenerator }) {
  if (!repository?.create || !repository?.get || !repository?.transition ||
      !repository?.findTransition || !clock?.now || !idGenerator?.next) {
    throw new TypeError("Task service ports missing");
  }
  return {
    async create({ ownerUserId }) {
      if (!ownerUserId) throw new TypeError("Owner required");
      const now = utcTimestamp(clock);
      const task = { taskId:idGenerator.next(),ownerUserId,status:"RECEIVED",
        createdAt:now,updatedAt:now,version:1,planHash:null,headHash:null };
      await repository.create(task);
      return task;
    },
    async transition({ taskId, ownerUserId, to, expectedVersion, transitionId, occurredAt,
      actor, payload = {}, planHash, approval = null, reconciliationOutcome = null }) {
      const safePayload = taskEventPayloadContract(payload);
      if (!transitionId) throw new TypeError("Caller-supplied deterministic transition ID required");
      if (!actor || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
        throw new TypeError("Actor and expected version required");
      }
      const eventTime = assertUtcTimestamp(occurredAt, "transition.occurredAt");
      const now = utcTimestamp(clock);
      const current = await repository.get(taskId, ownerUserId);
      if (!current) throw Object.assign(new Error("Task not found"), { code:"NOT_FOUND" });

      if (expectedVersion !== current.version) {
        const existing = await repository.findTransition(transitionId, taskId);
        if (existing && existing.eventType === "TASK_" + to &&
            existing.sequenceNo === expectedVersion + 1 && existing.occurredAt === eventTime &&
            existing.actor === actor) {
          const replayHash = await sha256Hex({
            eventId:transitionId,taskId,eventType:"TASK_" + to,occurredAt:eventTime,
            actor,payload:safePayload,previousHash:existing.previousHash
          });
          if (replayHash === existing.integrityHash) {
            return { ...current, transitionResult:{status:"already_applied",transitionId} };
          }
        }
        throw Object.assign(new Error("Task changed or version mismatch"), { code:"CONFLICT" });
      }

      assertTransition(current.status,to,{
        approvalValid:Boolean(approval?.status==="approved" && Date.parse(approval.expiresAt)>Date.parse(now)),
        approvalPlanHash:approval?.planHash,currentPlanHash:current.planHash,reconciliationOutcome
      });
      const nextPlanHash = planHash === undefined ? current.planHash : planHash;
      const event = { eventId:transitionId,taskId,eventType:"TASK_" + to,
        occurredAt:eventTime,actor,payload:safePayload,previousHash:current.headHash ?? null };
      event.integrityHash = await sha256Hex(event);
      const result = await repository.transition({
        taskId,ownerUserId,expectedVersion,expectedHeadHash:current.headHash ?? null,
        from:current.status,to,transitionId,occurredAt:eventTime,actor,payload:safePayload,
        nextHeadHash:event.integrityHash,planHash:nextPlanHash,approval
      });
      const latest = result.status === "already_applied"
        ? await repository.get(taskId,ownerUserId) : null;
      return latest ? { ...latest, transitionResult:result } : {
        ...current,status:to,updatedAt:eventTime,version:current.version+1,
        planHash:nextPlanHash,headHash:event.integrityHash,lastTransitionId:transitionId,
        transitionResult:result
      };
    }
  };
}
