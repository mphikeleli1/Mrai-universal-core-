import { inboundEventContract } from "../contracts/inbound-event.js";
function normalizeSender(value) {
 if(typeof value!=="string") return null;
 const digits=value.split("@")[0].replace(/\D/g,"");
 if(digits.length<8||digits.length>15) return null;
 return "+"+digits;
}
function greenApiMessage(body) {
 const data=body.messageData??{},type=data.typeMessage,id=body.idMessage??data.idMessage;
 const sender=normalizeSender(body.senderData?.sender??body.senderData?.chatId);
 if(typeof id!=="string"||!id||!sender) throw Object.assign(new Error("Missing provider message identity"),{code:"INVALID_WEBHOOK_EVENT"});
 if(type==="textMessage"||type==="extendedTextMessage") {
  const text=data.textMessageData?.textMessage??data.extendedTextMessageData?.text??"";
  if(/^https?:\/\/\S+$/i.test(text.trim())) return {id,sender,content:{type:"link",url:text.trim()}};
  return {id,sender,content:{type:"text",text}};
 }
 if(type==="imageMessage"||type==="documentMessage"||type==="audioMessage"||type==="voiceMessage") {
  const kind=type==="imageMessage"?"photo":type==="documentMessage"?"document":"voice";
  return {id,sender,content:{type:kind,mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName}};
 }
 if(type==="buttonsResponseMessage" || type==="buttonsMessage") {
  const choice=data.buttonsResponseMessage??data.buttonsMessage?.buttons??{};
  if(typeof choice.buttonId==="string") return {id,sender,content:{type:"button_reply",choiceId:choice.buttonId,title:choice.buttonText}};
 }
 if(type==="listResponseMessage" || type==="listMessage") {
  const choice=data.listResponseMessage??data.listMessage??{};
  if(typeof choice.selectedRowId==="string") return {id,sender,content:{type:"list_reply",choiceId:choice.selectedRowId,title:choice.title??null}};
 }
 if(type==="quotedMessage"&&data.extendedTextMessageData?.text) return {id,sender,content:{type:"text",text:data.extendedTextMessageData.text}};
 return {id,sender,content:{type:"unsupported"}};
}
export function createChannelService({repository,deduplicator,normalizer,payloadService,coreStub,outboundService,idGenerator,clock,identityService,lookupKeyId,provider="green-api"}) {
 for(const [name,value,method] of [["repository",repository,"insertInbound"],["deduplicator",deduplicator,"accept"],["normalizer",normalizer,"normalize"],["payloadService",payloadService,"prepare"],["coreStub",coreStub,"handle"],["outboundService",outboundService,"send"],["idGenerator",idGenerator,"next"],["clock",clock,"now"],["identityService",identityService,"create"]]) if(!value||typeof value[method]!=="function") throw new TypeError(name+" dependency missing");
 if(!lookupKeyId) throw new TypeError("Channel identity lookup key ID required");
 return {
  async receive(raw) {
   const canonical=greenApiMessage(raw),normalized=normalizer.normalize(canonical.content),now=clock.now();
   const prior=await repository.getInboundByProvider(provider,canonical.id);
   if(prior) return {status:"duplicate",inboundEventId:prior.inbound_event_id,pending:prior.status==="received"||prior.status==="processing"};
   const identity=await repository.findOrCreateChannelIdentity({provider,externalId:canonical.sender,now,idGenerator,identityService,lookupKeyId});
   const conversation=await repository.findOrCreateConversation({userId:identity.userId,channel:"whatsapp",now,idGenerator});
   const eventId=idGenerator.next();
   let payloadRecord=null;
   if(normalized.supported&&!["voice","photo","document"].includes(normalized.messageType)) {
    const protectedValue=normalized.messageType==="text"?{text:normalized.text}:normalized;
    payloadRecord=await payloadService.prepare({ownerUserId:identity.userId,purpose:"channel.inbound."+normalized.messageType,value:protectedValue});
   }
   const event=inboundEventContract({inboundEventId:eventId,provider,providerMessageId:canonical.id,channelIdentityId:identity.channelIdentityId,
    conversationId:conversation.conversationId,messageType:normalized.messageType,payloadRef:payloadRecord?.payloadId??null,
    mediaRef:normalized.mediaRef??null,mediaMimeType:normalized.mimeType??null,mediaSizeBytes:normalized.sizeBytes??null,
    mediaFileName:normalized.fileName??null,mediaStatus:normalized.mediaStatus??"not_applicable",receivedAt:now,normalizedAt:now,failureCode:normalized.failureCode??null});
   const accepted=await deduplicator.accept(event,payloadRecord);
   if(accepted.status==="duplicate") {
    const existing=await repository.getInboundByProvider(provider,canonical.id);
    return {status:"duplicate",inboundEventId:existing?.inbound_event_id??null,pending:existing?.status==="received"||existing?.status==="processing"};
   }
   return {status:"new",inboundEventId:eventId,pending:true};
  },
  async process(inboundEventId) {
   const row=await repository.getInbound(inboundEventId);
   if(!row) throw Object.assign(new Error("Inbound event not found"),{code:"INBOUND_NOT_FOUND"});
   if(row.status==="processed"||row.status==="unsupported") return {status:"already_processed"};
   try { await repository.markProcessing(inboundEventId,clock.now(),60); }
   catch(error) { if(error?.code==="INBOUND_STATE_CONFLICT") return {status:"already_processing"}; throw error; }
   let reply;
   if(["voice","photo","document"].includes(row.message_type)) reply="I see you sent a file. File handling is not enabled yet. Please describe what you need in text for now.";
   else if(row.message_type==="unsupported") reply="I couldn't read that message format. Please send your request as text.";
   else {
    const decision=await coreStub.handle({inboundEventId,conversationId:row.conversation_id,userId:row.user_id,messageType:row.message_type,payloadRef:row.payload_ref});
    reply=decision?.reply??"I received your message. What would you like me to help you with?";
   }
   const identity=await repository.getConversationIdentity(row.channel_identity_id);
   const sent=await outboundService.send({ownerUserId:row.user_id,conversationId:row.conversation_id,clientMessageId:"reply:"+inboundEventId,type:"text",text:reply,recipient:identity.external_id});
   await repository.markProcessed(inboundEventId,row.failure_code??null);
   return {status:"processed",outboundStatus:sent.status};
  }
 };
}
