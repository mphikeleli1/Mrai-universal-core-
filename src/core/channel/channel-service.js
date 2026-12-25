import { inboundEventContract } from "../contracts/inbound-event.js";

function normalizeSender(value) {
  if(typeof value!=="string") return null;
  const raw=value.split("@")[0].replace(/[^\d+]/g,"");
  const digits=raw.replace(/\D/g,"");
  if(digits.length<8 || digits.length>15) return null;
  return "+"+digits;
}
function greenApiMessage(body) {
  const data=body.messageData??{};
  const type=data.typeMessage;
  const id=body.idMessage??data.idMessage;
  const sender=normalizeSender(body.senderData?.sender??body.senderData?.chatId);
  if(typeof id!=="string" || !id || !sender) throw Object.assign(new Error("Missing provider message identity"),{code:"INVALID_WEBHOOK_EVENT"});
  if(type==="textMessage" || type==="extendedTextMessage") return {id,sender,content:{type:"text",text:data.textMessageData?.textMessage??data.extendedTextMessageData?.text??""}};
  if(type==="imageMessage") return {id,sender,content:{type:"photo",mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName}};
  if(type==="documentMessage") return {id,sender,content:{type:"document",mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName}};
  if(type==="audioMessage" || type==="voiceMessage") return {id,sender,content:{type:"voice",mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName}};
  if(type==="quotedMessage" && data.extendedTextMessageData?.text) return {id,sender,content:{type:"text",text:data.extendedTextMessageData.text}};
  return {id,sender,content:{type:"unsupported"}};
}

export function createChannelService({ repository, deduplicator, normalizer, payloadService, coreStub, outboundService, idGenerator, clock, identityService, lookupKeyId, provider="green-api" }) {
  for (const [name,value,method] of [["repository",repository,"insertInbound"],["deduplicator",deduplicator,"accept"],["normalizer",normalizer,"normalize"],["payloadService",payloadService,"prepare"],["coreStub",coreStub,"handle"],["outboundService",outboundService,"send"],["idGenerator",idGenerator,"next"],["clock",clock,"now"],["identityService",identityService,"create"]]) {
    if(!value || typeof value[method]!=="function") throw new TypeError(name+" dependency missing");
  }
  if(!lookupKeyId) throw new TypeError("Channel identity lookup key ID required");
  return {
    async receive(raw) {
      const canonical=greenApiMessage(raw);
      const normalized=normalizer.normalize(canonical.content);
      const now=clock.now();
      const identity=await repository.findOrCreateChannelIdentity({provider,externalId:canonical.sender,now,idGenerator,identityService,lookupKeyId});
      const conversation=await repository.findOrCreateConversation({userId:identity.userId,channel:"whatsapp",now,idGenerator});
      const eventId=idGenerator.next();
      let payloadRecord=null;
      if(normalized.messageType==="text" && normalized.supported) {
        payloadRecord=await payloadService.prepare({ownerUserId:identity.userId,purpose:"channel.inbound.text",value:{text:normalized.text}});
      }
      const event=inboundEventContract({
        inboundEventId:eventId,provider,providerMessageId:canonical.id,channelIdentityId:identity.channelIdentityId,
        conversationId:conversation.conversationId,messageType:normalized.messageType,
        payloadRef:payloadRecord?.payloadId??null,mediaRef:normalized.mediaRef??null,mediaMimeType:normalized.mimeType??null,
        mediaSizeBytes:normalized.sizeBytes??null,mediaFileName:normalized.fileName??null,
        mediaStatus:normalized.mediaStatus??"not_applicable",receivedAt:now,normalizedAt:now,
        failureCode:normalized.failureCode??null
      });
      const accepted=await deduplicator.accept(event,payloadRecord);
      if(accepted.status==="duplicate") return {status:"duplicate"};
      return {status:"new",inboundEventId:eventId};
    },
    async process(inboundEventId) {
      const row=await repository.getInbound(inboundEventId);
      if(!row) throw Object.assign(new Error("Inbound event not found"),{code:"INBOUND_NOT_FOUND"});
      if(row.status==="processed" || row.status==="unsupported") return {status:"already_processed"};
      await repository.markProcessing(inboundEventId);
      let reply;
      if(["voice","photo","document"].includes(row.message_type)) {
        reply="I see you sent a file. File handling is not enabled yet. Please describe what you need in text for now.";
      } else if(row.message_type==="unsupported") {
        reply="I couldn't read that message format. Please send your request as text.";
      } else {
        const decision=await coreStub.handle({inboundEventId,conversationId:row.conversation_id,userId:row.user_id,messageType:row.message_type,payloadRef:row.payload_ref});
        reply=decision?.reply??"I received your message. What would you like me to help you with?";
      }
      await repository.markProcessed(inboundEventId,row.failure_code??null);
      const identity=await repository.getConversationIdentity(row.conversation_id);
      await outboundService.send({ownerUserId:row.user_id,conversationId:row.conversation_id,clientMessageId:"reply:"+inboundEventId,type:"text",text:reply,recipient:identity.external_id});
      return {status:"processed"};
    }
  };
}
