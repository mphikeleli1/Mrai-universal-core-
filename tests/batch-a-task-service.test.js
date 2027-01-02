import test from "node:test";
import assert from "node:assert/strict";
import { createTaskService } from "../src/core/tasks/task-service.js";

test("task service requires deterministic event identity and safely recognizes exact replay", async () => {
  let row = null;
  const events = new Map();
  const repository = {
    create: async task => { row = task; },
    get: async () => row,
    findTransition: async (id, taskId) => events.get(id)?.taskId === taskId ? events.get(id) : null,
    transition: async input => {
      if (input.expectedVersion !== row.version) throw Object.assign(new Error("conflict"), { code:"CONFLICT" });
      const event = {
        eventId:input.transitionId,taskId:input.taskId,eventType:"TASK_" + input.to,
        occurredAt:input.occurredAt,actor:input.actor,payload:input.payload,
        previousHash:input.expectedHeadHash,integrityHash:input.nextHeadHash,
        sequenceNo:input.expectedVersion+1,transitionId:input.transitionId
      };
      events.set(input.transitionId,event);
      row = { ...row,status:input.to,version:input.expectedVersion+1,updatedAt:input.occurredAt,
        planHash:input.planHash,headHash:input.nextHeadHash,lastTransitionId:input.transitionId };
      return {status:"applied",version:row.version,transitionId:input.transitionId};
    }
  };
  const service=createTaskService({
    repository,clock:{now:()=>"2026-12-25T10:00:00.000Z"},
    idGenerator:{next:(()=>{let n=0;return()=>"task-"+(++n);})()}
  });
  const task=await service.create({ownerUserId:"u"});
  const input={taskId:task.taskId,ownerUserId:"u",to:"CLARIFYING",expectedVersion:1,
    transitionId:"inbound-message-1",occurredAt:"2026-12-25T10:00:01.000Z",actor:"user",payload:{interpretationId:"interpretation-1"}};
  await assert.rejects(()=>service.transition({...input,transitionId:undefined}),/deterministic transition ID/);
  await assert.rejects(()=>service.transition({...input,payload:{text:"help"}}),/Unknown field/);
  await assert.rejects(()=>service.transition({...input,payload:{interpretationId:"private text"}}),/bounded opaque identifier/);
  await assert.rejects(()=>service.transition({...input,payload:{reason:"private text"}}),/approved fixed code/);
  await assert.rejects(()=>service.transition({...input,payload:"private message"}),/plain object/);
  const next=await service.transition(input);
  assert.equal(next.version,2); assert.equal(next.status,"CLARIFYING");
  const replay=await service.transition(input);
  assert.equal(replay.version,2); assert.equal(replay.transitionResult.status,"already_applied");
  await assert.rejects(()=>service.transition({...input,transitionId:"stale-event"}),{code:"CONFLICT"});
  await assert.rejects(()=>service.transition({...input,to:"COMPLETED",expectedVersion:2,transitionId:"illegal-event"}),{code:"INVALID_TRANSITION"});
});
