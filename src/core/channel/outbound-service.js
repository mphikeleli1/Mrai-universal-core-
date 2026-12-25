import { outboundMessageContract } from "../contracts/outbound-message.js";
import { sha256Hex } from "../security/canonical-json.js";

export function createOutboundService({repository,providerClient,formatAdapter,payloadService,idGenerator,clock,resolveRecipient,reconciliation}) {
  for(const [name,value,method] of [["repository",repository,"insertOutbound"],["providerClient",providerClient,"sendText"],["formatAdapter",formatAdapter,"format"],["payloadService",payloadService,"prepare"],["idGenerator",idGenerator,"next"],["clock",clock,"now"],["resolveRecipient",resolveRecipient]]) {
    if(!value || (method && typeof value[method]!=="function")) throw new TypeError(name+" dependency missing");
  }
  return {
    async send(input) {
      const formatted=formatAdapter.format(input);
      if(!input.clientMessageId || !input.ownerUserId || !input.conversationId) throw new TypeError("Outbound idempotency, owner and conversation are required");
      const requestHash=await sha256Hex(formatted);
      let row=await repository.getOutbound(input.clientMessageId);
      if(row && row.request_hash!==requestHash) throw Object.assign(new Error("Client message ID was reused with different content"),{code:"IDEMPOTENCY_KEY_REUSE"});
      if(row && row.status!=="queued") return {status:row.status,duplicate:true,clientMessageId:input.clientMessageId};
      if(!row) {
        const payload=await payloadService.prepare({ownerUserId:input.ownerUserId,purpose:"channel.outbound.message",value:formatted});
        const message=outboundMessageContract({
          outboundMessageId:idGenerator.next(),clientMessageId:input.clientMessageId,conversationId:input.conversationId,
          taskId:input.taskId??null,messageType:input.type,payloadRef:payload.payloadId,requestHash,
          status:"queued",reconciliationAttempts:0,createdAt:clock.now()
        });
        const inserted=await repository.insertOutbound({...message,payloadRecord:payload});
        if(inserted.status==="duplicate") {
          row=inserted.row;
          if(row.request_hash!==requestHash) throw Object.assign(new Error("Client message ID was reused with different content"),{code:"IDEMPOTENCY_KEY_REUSE"});
          if(row.status!=="queued") return {status:row.status,duplicate:true,clientMessageId:input.clientMessageId};
        }
      }
      if(row?.provider_attempt_started_at) {
        const age=Date.parse(clock.now())-Date.parse(row.provider_attempt_started_at);
        if(age<60000) return {status:"pending",clientMessageId:input.clientMessageId};
        await repository.markOutboundOutcomeUnknown({clientMessageId:input.clientMessageId,errorCode:"INTERRUPTED_PROVIDER_ATTEMPT",occurredAt:clock.now()});
        return {status:"outcome_unknown",clientMessageId:input.clientMessageId};
      }
      const startedAt=clock.now();
      const claimed=await repository.claimOutboundSend({clientMessageId:input.clientMessageId,startedAt});
      if(!claimed) return {status:"pending",clientMessageId:input.clientMessageId};
      try {
        const recipient=input.recipient??await resolveRecipient(input.conversationId);
        let result;
        if(formatted.type==="text") result=await providerClient.sendText({chatId:recipient,message:formatted.text});
        else if(formatted.type==="template") result=await providerClient.sendTemplate({chatId:recipient,templateId:formatted.templateId,params:formatted.params});
        else if(formatted.type==="buttons") result=await providerClient.sendButtons({chatId:recipient,message:formatted.text,buttons:formatted.buttons});
        else if(formatted.type==="list") result=await providerClient.sendList({chatId:recipient,message:formatted.text,rows:formatted.rows});
        else throw Object.assign(new Error("Unsupported provider send type"),{code:"UNSUPPORTED_SEND_TYPE"});
        if(!result?.providerMessageId) throw Object.assign(new Error("Provider confirmation missing ID"),{code:"PROVIDER_OUTCOME_UNKNOWN"});
        await repository.markOutboundSent({clientMessageId:input.clientMessageId,providerMessageId:result.providerMessageId,sentAt:clock.now()});
        return {status:"sent",providerMessageId:result.providerMessageId};
      } catch(error) {
        if(error?.status && error.status>=400 && error.status<500) {
          await repository.markOutboundFailed({clientMessageId:input.clientMessageId,errorCode:error.code,occurredAt:clock.now()});
          return {status:"failed"};
        }
        await repository.markOutboundOutcomeUnknown({clientMessageId:input.clientMessageId,errorCode:error.code,occurredAt:clock.now()});
        return {status:"outcome_unknown"};
      }
    },
    async reconcile(clientMessageId) {
      if(!reconciliation || typeof reconciliation.lookup!=="function") throw Object.assign(new Error("Provider reconciliation is not configured; do not retry uncertain send"),{code:"RECONCILIATION_UNAVAILABLE"});
      const row=await repository.getOutbound(clientMessageId);
      if(!row || row.status!=="outcome_unknown") throw new TypeError("Only outcome_unknown messages can be reconciled");
      const result=await reconciliation.lookup({clientMessageId,conversationId:row.conversation_id});
      const status=result?.status==="sent"?"sent":result?.status==="not_sent"?"failed":"outcome_unknown";
      await repository.recordReconciliation({clientMessageId,status,providerMessageId:result?.providerMessageId??null,reconciledAt:clock.now()});
      return status;
    }
  };
}
