import { outboundMessageContract } from "../contracts/outbound-message.js";
export function createOutboundService({repository,providerClient,formatAdapter,payloadService,idGenerator,clock,resolveRecipient,reconciliation}) {
  for(const [n,v,m] of [["repository",repository,"insertOutbound"],["providerClient",providerClient,"sendText"],["formatAdapter",formatAdapter,"format"],["payloadService",payloadService,"prepare"],["idGenerator",idGenerator,"next"],["clock",clock,"now"],["resolveRecipient",resolveRecipient]]) if(!v || (m && typeof v[m]!=="function")) throw new TypeError(n+" dependency missing");
  return {
    async send(input) {
      const formatted=formatAdapter.format(input);
      if(!input.clientMessageId || !input.ownerUserId || !input.conversationId) throw new TypeError("Outbound idempotency, owner and conversation are required");
      const existing=await repository.getOutbound(input.clientMessageId);
      if(existing) return {status:"duplicate",clientMessageId:input.clientMessageId};
      const payload=await payloadService.prepare({ownerUserId:input.ownerUserId,purpose:"channel.outbound.message",value:formatted});
      const message=outboundMessageContract({outboundMessageId:idGenerator.next(),clientMessageId:input.clientMessageId,conversationId:input.conversationId,
        taskId:input.taskId??null,messageType:input.type,payloadRef:payload.payloadId,status:"queued",reconciliationAttempts:0,createdAt:clock.now()});
      const inserted=await repository.insertOutbound({...message,payloadRecord:payload});
      if(inserted.status==="duplicate") return {status:"duplicate",clientMessageId:input.clientMessageId};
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
