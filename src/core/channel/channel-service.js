import { inboundEventContract } from "../contracts/inbound-event.js";

function greenApiMessage(body) {
  const data=body.messageData??{};
  const type=body.messageData?.typeMessage;
  const id=body.idMessage??body.messageData?.idMessage;
  const sender=body.senderData?.sender??body.senderData?.chatId;
  if (typeof id!=="string" || !id || typeof sender!=="string" || !sender) throw Object.assign(new Error("Missing provider message identity"),{code:"INVALID_WEBHOOK_EVENT"});
  if (type==="textMessage" || type==="extendedTextMessage") return { id,sender,content:{type:"text",text:data.textMessageData?.textMessage??data.extendedTextMessageData?.text??""} };
  if (type==="imageMessage") return { id,sender,content:{type:"photo",mediaRef:data.fileMessageData?.downloadUrl??data.imageMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName} };
  if (type==="documentMessage") return { id,sender,content:{type:"document",mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName} };
  if (type==="audioMessage" || type==="voiceMessage") return { id,sender,content:{type:"voice",mediaRef:data.fileMessageData?.downloadUrl??data.fileMessageData?.fileName??id,mimeType:data.fileMessageData?.mimeType,sizeBytes:data.fileMessageData?.fileSize,fileName:data.fileMessageData?.fileName} };
  if (type==="quotedMessage" && data.extendedTextMessageData?.text) return { id,sender,content:{type:"text",text:data.extendedTextMessageData.text} };
  return { id,sender,content:{type:"unsupported"} };
}

export function createChannelService({ repository, deduplicator, normalizer, payloadService, coreStub, outboundService, idGenerator, clock, provider="green-api" }) {
  for (const [name, value, method] of [["repository",repository,"insertInbound"],["deduplicator",deduplicator,"accept"],["normalizer",normalizer,"normalize"],["payloadService",payloadService,"store"],["coreStub",coreStub,"handle"],["outboundService",outboundService,"send"],["idGenerator",idGenerator,"next"],["clock",clock,"now"]]) {
    if (!value || typeof value[method] !== "function") throw new TypeError(name+" dependency missing");
  }
  return {
    async receive(raw) {
      const canonical=greenApiMessage(raw);
      const normalized=normalizer.normalize(canonical.content);
      const identity=await repository.findOrCreateChannelIdentity({provider,externalId:canonical.sender,now:clock.now(),idGenerator});
      const conversation=await repository.findOrCreateConversation({userId:identity.userId,channel:"whatsapp",now:clock.now(),idGenerator});
      const eventId=idGenerator.next();
      let payloadRef=null;
      if (normalized.messageType==="text" && normalized.supported) payloadRef=await payloadService.store({ownerUserId:identity.userId,purpose:"channel.inbound.text",value:{text:normalized.text}});
      const event=inboundEventContract({
        inboundEventId:eventId,provider,providerMessageId:canonical.id,channelIdentityId:identity.channelIdentityId,
        conversationId:conversation.conversationId,messageType:normalized.messageType,
        payloadRef,mediaRef:normalized.mediaRef??null,mediaMimeType:normalized.mimeType??null,
        mediaSizeBytes:normalized.sizeBytes??null,mediaFileName:normalized.fileName??null,
        mediaStatus:normalized.mediaStatus??"not_applicable",receivedAt:clock.now(),
        normalizedAt:clock.now(),failureCode:normalized.failureCode??null
      });
      const accepted=await deduplicator.accept(event);
      if (accepted.status==="duplicate") return {status:"duplicate"};
      await repository.markProcessing(eventId);
      let reply;
      if (["voice","photo","document"].includes(normalized.messageType)) {
        reply="I see you sent a file. File handling is not enabled yet. Please describe what you need in text for now.";
      } else if (!normalized.supported) {
        reply="I couldn't read that message format. Please send your request as text.";
      } else {
        const decision=await coreStub.handle({inboundEventId:eventId,conversationId:conversation.conversationId,userId:identity.userId,messageType:normalized.messageType,payloadRef});
        reply=decision?.reply??"I received your message. What would you like me to help you with?";
      }
      await repository.markProcessed(eventId,normalized.supported?null:normalized.failureCode??"unsupported_message_type");
      await outboundService.send({conversationId:conversation.conversationId,clientMessageId:"reply:"+eventId,type:"text",text:reply});
      return {status:"new",inboundEventId:eventId};
    }
  };
}
