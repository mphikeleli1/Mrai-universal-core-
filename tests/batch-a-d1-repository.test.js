import test from "node:test";
import assert from "node:assert/strict";
import { createD1TaskRepository } from "../src/core/infrastructure/d1/task-repository.js";

test("repository fails closed when D1 reports a mixed task/event result", async () => {
  const statement = { bind() { return this; } };
  const db = {
    prepare() { return statement; },
    async batch() { return [{ meta: { changes: 1 } }, { meta: { changes: 0 } }]; }
  };
  const repository = createD1TaskRepository(db);
  await assert.rejects(repository.transition({
    taskId: "task", ownerUserId: "user", expectedVersion: 1,
    from: "RECEIVED", to: "CLARIFYING", transitionId: "event-1",
    occurredAt: "2026-12-25T10:00:00.000Z", actor: "user", payload: {},
    nextHeadHash: "hash-1", planHash: null
  }), { code: "ATOMIC_TRANSITION_AMBIGUOUS" });
});
