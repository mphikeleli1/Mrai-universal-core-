import { assertTransition } from "./task-state.js";
import { sha256Hex } from "../security/canonical-json.js";
import { utcTimestamp } from "../ports/index.js";

export function createTaskService({ repository, clock, idGenerator }) {
  if (!repository?.create || !repository?.get || !repository?.transition ||
      !clock?.now || !idGenerator?.next) throw new TypeError("Task service ports missing");
  return {
    async create({ ownerUserId }) {
      if (!ownerUserId) throw new TypeError("Owner required");
      const now = utcTimestamp(clock);
      const task = { taskId: idGenerator.next(), ownerUserId, status: "RECEIVED",
        createdAt: now, updatedAt: now, version: 1, planHash: null, headHash: null };
      await repository.create(task);
      return task;
    },
    async transition({ taskId, ownerUserId, to, expectedVersion, transitionId, actor,
      payload = {}, planHash, approval = null, reconciliationOutcome = null }) {
      if (!transitionId) throw new TypeError("Caller-supplied deterministic transition ID required");
      if (!actor || !Number.isSafeInteger(expectedVersion)) throw new TypeError("Actor and expected version required");
      const current = await repository.get(taskId, ownerUserId);
      if (!current) throw Object.assign(new Error("Task not found"), { code: "NOT_FOUND" });
      if (expectedVersion !== current.version) throw Object.assign(new Error("Task changed or version mismatch"), { code: "CONFLICT" });
      const occurredAt = utcTimestamp(clock);
      assertTransition(current.status, to, {
        approvalValid: Boolean(approval?.status === "approved" && Date.parse(approval.expiresAt) > Date.parse(occurredAt)),
        approvalPlanHash: approval?.planHash, currentPlanHash: current.planHash,
        reconciliationOutcome
      });
      const nextPlanHash = planHash === undefined ? current.planHash : planHash;
      const event = { eventId: transitionId, taskId, eventType: "TASK_" + to,
        occurredAt, actor, payload, previousHash: current.headHash ?? null };
      event.integrityHash = await sha256Hex(event);
      const result = await repository.transition({
        taskId, ownerUserId, expectedVersion, expectedHeadHash: current.headHash ?? null,
        from: current.status, to, transitionId, occurredAt, actor, payload,
        nextHeadHash: event.integrityHash, planHash: nextPlanHash, approval
      });
      return { ...current, status: to, updatedAt: occurredAt, version: current.version + 1,
        planHash: nextPlanHash, headHash: event.integrityHash, lastTransitionId: transitionId,
        transitionResult: result };
    }
  };
}
