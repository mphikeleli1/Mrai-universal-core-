import test from "node:test";
import assert from "node:assert/strict";
import { createTaskService } from "../src/core/tasks/task-service.js";

test("task service requires caller-supplied transition IDs and rejects stale or illegal transitions", async () => {
  let row = null;
  const events = [];
  const repository = {
    create: async task => { row = task; },
    get: async () => row,
    transition: async input => {
      if (input.expectedVersion !== row.version) throw Object.assign(new Error("conflict"), { code: "CONFLICT" });
      const result = { status: "applied", version: input.expectedVersion + 1, transitionId: input.transitionId };
      row = { ...row, status: input.to, version: result.version, updatedAt: input.occurredAt,
        planHash: input.planHash, headHash: input.nextHeadHash, lastTransitionId: input.transitionId };
      events.push(input);
      return result;
    }
  };
  const service = createTaskService({
    repository, clock: { now: () => "2026-12-25T10:00:00.000Z" },
    idGenerator: { next: (() => { let n = 0; return () => "task-" + (++n); })() }
  });
  const task = await service.create({ ownerUserId: "u" });
  assert.equal(task.status, "RECEIVED");
  await assert.rejects(() => service.transition({
    taskId: task.taskId, ownerUserId: "u", to: "CLARIFYING", expectedVersion: 1, actor: "user"
  }), /deterministic transition ID/);
  const next = await service.transition({
    taskId: task.taskId, ownerUserId: "u", to: "CLARIFYING", expectedVersion: 1,
    transitionId: "inbound-message-1", actor: "user"
  });
  assert.equal(next.version, 2);
  assert.equal(next.status, "CLARIFYING");
  assert.equal(events[0].transitionId, "inbound-message-1");
  await assert.rejects(() => service.transition({
    taskId: task.taskId, ownerUserId: "u", to: "READY_FOR_REVIEW", expectedVersion: 1,
    transitionId: "stale-event", actor: "user"
  }), { code: "CONFLICT" });
  await assert.rejects(() => service.transition({
    taskId: task.taskId, ownerUserId: "u", to: "COMPLETED", expectedVersion: 2,
    transitionId: "illegal-event", actor: "user"
  }), { code: "INVALID_TRANSITION" });
});
