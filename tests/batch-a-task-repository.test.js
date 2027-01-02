import test from "node:test";
import assert from "node:assert/strict";
import { createD1TaskRepository } from "../src/infrastructure/d1/task-repository.js";

test("D1 task repository rejects caller-supplied event payload fields before preparing writes", () => {
  let prepared = 0;
  const db = {
    prepare() {
      prepared++;
      return { bind() { return this; } };
    },
    batch() { throw new Error("not used by this test"); }
  };
  const repository = createD1TaskRepository(db);
  const input = {
    taskId:"task-1", ownerUserId:"owner-1", expectedVersion:1,
    from:"RECEIVED", to:"CLARIFYING", transitionId:"transition-1",
    occurredAt:"2027-01-02T00:00:00.000Z", actor:"user",
    payload:{message:"private candidate text"}, nextHeadHash:"a".repeat(64),
    planHash:null
  };
  assert.throws(() => repository.prepareTransition(input), /Unknown field/);
  assert.equal(prepared, 0, "invalid event payload must be rejected before SQL preparation");
  assert.throws(() => repository.prepareTransition({...input,payload:{interpretationId:"private text"}}), /bounded opaque identifier/);
  assert.throws(() => repository.prepareTransition({...input,payload:{reason:"arbitrary text"}}), /approved fixed code/);
  const valid = repository.prepareTransition({...input,payload:{interpretationId:"interpretation-1"}});
  assert.equal(valid.count, 2);
  const fixedReason = repository.prepareTransition({...input,payload:{reason:"CLARIFICATION_EXPIRED"}});
  assert.equal(fixedReason.count, 2);
  assert.equal(prepared, 4);
});
