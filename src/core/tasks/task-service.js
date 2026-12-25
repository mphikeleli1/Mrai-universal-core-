import {assertTransition} from "./task-state.js";
import {sha256Hex} from "../security/canonical-json.js";
export function createTaskService({repository,clock,idGenerator}){
 if(!repository?.create||!repository?.get||!repository?.transition||!repository?.latestHash||!clock?.now||!idGenerator?.next)throw new TypeError("Task service ports missing");
 return {
  async create({ownerUserId}){if(!ownerUserId)throw new TypeError("Owner required");const now=clock.now();const t={taskId:idGenerator.next(),ownerUserId,status:"RECEIVED",createdAt:now,updatedAt:now,version:1,planHash:null};await repository.create(t);return t;},
  async transition({taskId,ownerUserId,to,expectedVersion,actor,payload={},planHash=null,approval=null,reconciliationOutcome=null}){
   const current=await repository.get(taskId,ownerUserId);if(!current)throw Object.assign(new Error("Task not found"),{code:"NOT_FOUND"});
   if(expectedVersion!==current.version)throw Object.assign(new Error("Task changed or version mismatch"),{code:"CONFLICT"});
   assertTransition(current.status,to,{approvalValid:Boolean(approval?.status==="approved"&&Date.parse(approval.expiresAt)>Date.parse(clock.now())),approvalPlanHash:approval?.planHash,currentPlanHash:current.planHash,reconciliationOutcome});
   if(!actor||!Number.isSafeInteger(expectedVersion))throw new TypeError("Actor and expected version required");
   const now=clock.now(),event={eventId:idGenerator.next(),taskId,eventType:"TASK_"+to,occurredAt:now,actor,payload,previousHash:await repository.latestHash(taskId)};
   event.integrityHash=await sha256Hex({eventId:event.eventId,taskId,eventType:event.eventType,occurredAt:now,actor,payload,previousHash:event.previousHash});
   const next={...current,status:to,updatedAt:now,version:current.version+1,planHash:planHash??current.planHash};
   await repository.transition({current:next,expectedVersion,event});return next;
  }
 };
}
