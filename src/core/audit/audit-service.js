import {sha256Hex} from "../security/canonical-json.js";
export function createAuditService({repository}){
 if(!repository?.listEvents)throw new TypeError("Audit repository required");
 return {async verifyChain(taskId){const events=await repository.listEvents(taskId);let previousHash=null,sequence=2;for(const e of events){if(e.sequenceNo!==sequence||e.previousHash!==previousHash)return {valid:false,sequence,reason:"CHAIN_LINK_MISMATCH"};const hash=await sha256Hex({eventId:e.eventId,taskId:e.taskId,eventType:e.eventType,occurredAt:e.occurredAt,actor:e.actor,payload:e.payload,previousHash});if(hash!==e.integrityHash)return {valid:false,sequence,reason:"EVENT_HASH_MISMATCH"};previousHash=e.integrityHash;sequence++;}return {valid:true,eventCount:events.length,headHash:previousHash};}};
}