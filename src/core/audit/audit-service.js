import { sha256Hex } from "../security/canonical-json.js";
export function createAuditService({ repository }) {
  if (!repository?.listEvents) throw new TypeError("Audit repository required");
  return {
    async verifyChain(taskId) {
      const events = await repository.listEvents(taskId);
      if (events.length === 0) return { valid:true,eventCount:0,headHash:null };
      let previousHash = null;
      let sequence = events[0].sequenceNo;
      for (const event of events) {
        if (event.sequenceNo !== sequence || event.previousHash !== previousHash) {
          return { valid:false,sequence,reason:"CHAIN_LINK_MISMATCH" };
        }
        const hash = await sha256Hex({
          eventId:event.eventId,taskId:event.taskId,eventType:event.eventType,
          occurredAt:event.occurredAt,actor:event.actor,payload:event.payload,previousHash
        });
        if (hash !== event.integrityHash) return { valid:false,sequence,reason:"EVENT_HASH_MISMATCH" };
        previousHash = event.integrityHash;
        sequence++;
      }
      return { valid:true,eventCount:events.length,headHash:previousHash };
    }
  };
}
