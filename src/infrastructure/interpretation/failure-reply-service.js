export function createInterpretationFailureReplyService({
  jobRepository,outboxRepository,payloadSealer,activeSealKeyId,clock,idGenerator
}) {
  for (const [name,target,methods] of [
    ["jobRepository",jobRepository,["listPendingFailureNotifications"]],
    ["outboxRepository",outboxRepository,["enqueue"]],
    ["payloadSealer",payloadSealer,["seal"]],
    ["clock",clock,["now"]],
    ["idGenerator",idGenerator,["next"]]
  ]) {
    if(!target || methods.some(method=>typeof target[method]!=="function")) {
      throw new TypeError("Incomplete "+name);
    }
  }
  if(typeof activeSealKeyId!=="string" || !activeSealKeyId) {
    throw new TypeError("Active seal key ID is required");
  }

  function finalText(reason) {
    if(reason==="ALLOWANCE_EXHAUSTED") {
      return "I couldn't process your request because the available interpretation allowance has been used. Nothing has been started or changed. Please try again later.";
    }
    if(reason==="JOB_EXPIRED") {
      return "I couldn't process your request before it expired. Nothing has been started or changed. Please send it again if you still need help.";
    }
    if(reason==="ATTEMPTS_EXHAUSTED") {
      return "I couldn't reliably understand your message after several attempts. Nothing has been started or changed. Please try again with a clearer or shorter message.";
    }
    if(reason==="PROVIDER_TIMEOUT") {
      return "The interpretation service took too long to respond. Nothing has been started or changed. Please try again.";
    }
    if(reason==="PROVIDER_ERROR") {
      return "The interpretation service could not process your message. Nothing has been started or changed. Please try again.";
    }
    if(reason==="PAYLOAD_INVALID") {
      return "I couldn't safely read your message. Nothing has been started or changed. Please send it again.";
    }
    return "I couldn't process your request because a required check failed. Nothing has been started or changed. Please try again.";
  }

  async function enqueue({ownerUserId,conversationId,jobId,idempotencyKey,text}) {
    const createdAt=clock.now();
    const payloadId=idGenerator.next();
    const sealed=await payloadSealer.seal({
      ownerUserId,payloadId,purpose:"whatsapp-outbound",
      plaintext:JSON.stringify({v:1,text}),keyId:activeSealKeyId
    });
    return outboxRepository.enqueue({
      message:{
        outboundMessageId:idGenerator.next(),conversationId,ownerUserId,payloadId,
        deliveryClass:"session",status:"PENDING",idempotencyKey,createdAt
      },
      sealed
    });
  }

  return Object.freeze({
    async enqueueDeferred({candidate,reason}) {
      if(!candidate || typeof candidate.job_id!=="string" ||
        typeof candidate.owner_user_id!=="string" ||
        typeof candidate.conversation_id!=="string") return Object.freeze({queued:false,invalid:true});
      const result=await enqueue({
        ownerUserId:candidate.owner_user_id,conversationId:candidate.conversation_id,
        jobId:candidate.job_id,idempotencyKey:"jobdefer:"+candidate.job_id,
        text:"I received your request, but processing is temporarily unavailable. Nothing has been started or changed. Your request remains queued, but I can't promise when it will be processed."
      });
      return result;
    },
    async enqueuePendingFinalFailures({limit=10}={}) {
      if(!Number.isSafeInteger(limit) || limit<1 || limit>50) throw new TypeError("Invalid failure reply limit");
      const rows=await jobRepository.listPendingFailureNotifications({limit});
      let enqueued=0;
      for(const row of rows) {
        const result=await enqueue({
          ownerUserId:row.owner_user_id,conversationId:row.conversation_id,
          jobId:row.job_id,idempotencyKey:"jobfail:"+row.job_id,
          text:finalText(row.reason_code)
        });
        if(result?.queued) enqueued++;
      }
      return Object.freeze({examined:rows.length,enqueued});
    }
  });
}
