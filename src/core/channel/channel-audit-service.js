import { sha256Hex } from "../security/canonical-json.js";
export function createChannelAuditService({repository}) {
 if(!repository || typeof repository.listChannelAuditEvents!=="function") throw new TypeError("Channel audit repository required");
 return {
  async verifyConversation(conversationId) {
   const events=await repository.listChannelAuditEvents(conversationId);
   let previousHash=null, sequence=1;
   for(const event of events) {
    if(event.sequenceNo!==sequence || event.previousHash!==previousHash) return {valid:false,sequence,reason:"CHAIN_LINK_MISMATCH"};
    const expected=await sha256Hex({conversationId,sequence,eventType:event.eventType,occurredAt:event.occurredAt,
      subjectId:event.subjectId,payloadHash:event.payloadHash??null,previousHash});
    if(expected!==event.integrityHash) return {valid:false,sequence,reason:"EVENT_HASH_MISMATCH"};
    previousHash=event.integrityHash; sequence++;
   }
   const head=await repository.getChannelAuditHead(conversationId);
   if((head?.sequenceNo??0)!==events.length || (head?.headHash??null)!==previousHash) return {valid:false,reason:"HEAD_MISMATCH"};
   return {valid:true,eventCount:events.length,headHash:previousHash};
  }
 };
}
