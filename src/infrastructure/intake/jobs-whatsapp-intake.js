import { createDurableJobsCandidateConsentFlow } from "../../core/jobs/candidate-consent.js";
import { createJobsCandidateEnrollmentService } from "../../core/jobs/candidate-enrollment.js";
import { getVerifiedPersistedJobsEventMessageText } from "../../core/jobs/persisted-event-authority.js";
import { sha256Hex } from "../../core/security/canonical-json.js";

const PURPOSE = "CV_AND_JOB_SEARCH";
const REPLY_PHRASE = "I AGREE TO CV AND JOB SEARCH";
const NOTICE_WAIT = "I have queued the consent notice. Please wait until it has been sent before replying.";
const CONSENT_PROMPT = "Please reply with the exact consent phrase shown in the notice.";
const CONSENT_LIMIT = "The consent reply limit has been reached. This request cannot accept more replies.";
const PAUSED = "CV intake is paused because the required consent is not active. No new CV information was stored.";
const ANSWER_ACK = "Your CV information has been securely received for intake. CV creation and job applications are not yet available.";
const ENROLLED_ACK = "Your consent has been recorded. You can now send information for your CV intake.";

function readOutboundText(value) {
  let parsed;
  try { parsed=JSON.parse(value); } catch { return null; }
  if (!parsed || Object.getPrototypeOf(parsed)!==Object.prototype ||
      Object.keys(parsed).sort().join(",")!=="text,v" || parsed.v!==1 ||
      typeof parsed.text!=="string") return null;
  return parsed.text;
}

export function createJobsWhatsAppIntake({
  candidateRepository,consentRepository,persistedEventResolver,payloadLifecycle,
  outboxRepository,payloadSealer,activeSealKeyId,idGenerator,clock,noticeText,noticeVersion
}) {
  for (const [name,value,methods] of [
    ["candidateRepository",candidateRepository,["getByOwner"]],
    ["consentRepository",consentRepository,["getPendingByOwner","expirePending"]],
    ["persistedEventResolver",persistedEventResolver,["resolve"]],
    ["payloadLifecycle",payloadLifecycle,["create"]],
    ["outboxRepository",outboxRepository,["enqueue","findByIdempotencyKey"]],
    ["payloadSealer",payloadSealer,["seal","open"]],
    ["idGenerator",idGenerator,["next"]],
    ["clock",clock,["now"]]
  ]) if (!value || methods.some(method=>typeof value[method]!=="function")) {
    throw new TypeError("Incomplete Jobs WhatsApp intake dependency: "+name);
  }
  if (typeof noticeText!=="string" || !noticeText.trim() || noticeText.length>4000 ||
      typeof noticeVersion!=="string" || !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(noticeVersion) ||
      typeof activeSealKeyId!=="string" || !activeSealKeyId) {
    throw new TypeError("Approved Jobs consent notice configuration is required");
  }

  async function enqueueText(proof,text,idempotencyKey) {
    const now=clock.now();
    const payloadId=idGenerator.next();
    const sealed=await payloadSealer.seal({
      ownerUserId:proof.ownerUserId,payloadId,purpose:"whatsapp-outbound",
      plaintext:JSON.stringify({v:1,text}),keyId:activeSealKeyId
    });
    return outboxRepository.enqueue({
      message:{
        outboundMessageId:idGenerator.next(),conversationId:proof.conversationId,
        ownerUserId:proof.ownerUserId,payloadId,deliveryClass:"session",idempotencyKey,createdAt:now
      },
      sealed
    });
  }

  async function verifyNoticeSent({request,identityContext}) {
    const key="jobs-consent:"+request.requestId+":notice";
    const row=await outboxRepository.findByIdempotencyKey(key);
    if (!row || row.status!=="SENT_ACCEPTED" || row.ownerUserId!==identityContext.ownerUserId ||
        row.conversationId!==identityContext.conversationId || row.sealed?.ownerUserId!==identityContext.ownerUserId ||
        row.sealed?.purpose!=="whatsapp-outbound") return false;
    // Durable accepted-provider evidence must predate receipt of this inbound reply.
    const attempt=await outboxRepository.findAcceptedAttemptByIdempotencyKey(key,identityContext.receivedAt);
    if (!attempt || (attempt.providerMessageId && attempt.providerMessageId!==row.providerMessageId)) return false;
    try {
      return readOutboundText(await payloadSealer.open(row.sealed))===request.noticeText;
    } catch { return false; }
  }

  const consentFlow=createDurableJobsCandidateConsentFlow({
    repository:consentRepository,noticeText,noticeVersion,replyPhrase:REPLY_PHRASE,clock,
    verifyNoticeSent
  });
  const enrollment=createJobsCandidateEnrollmentService({repository:candidateRepository,idGenerator,clock});

  async function queueNotice(proof,request) {
    return enqueueText(proof,request.noticeText,"jobs-consent:"+request.requestId+":notice");
  }

  return Object.freeze({
    async shouldHandle({interpretationId,ownerUserId,capabilityId,kind,proposalAllowed=false}) {
      const isJobsProposal=proposalAllowed===true &&
        capabilityId==="cv_and_applications" && kind==="propose";
      const pending=await consentRepository.getPendingByOwner(ownerUserId,PURPOSE);
      // Only Jobs proposals or an owner with a pending consent exchange need
      // the Jobs-specific persisted-event proof. Ordinary unrelated messages
      // stay on the existing Core path without being claimed by Jobs.
      if (!isJobsProposal && !pending) return false;
      const proof=await persistedEventResolver.resolve(interpretationId);
      // An eligible Jobs event with a missing, revoked or mismatched persisted
      // route must fail closed; it must not silently fall through to Core.
      if (!proof || proof.ownerUserId!==ownerUserId) throw new Error("JOBS_EVENT_UNVERIFIED");
      if (pending) {
        // Only a distinct, exact consent reply received inside this request's
        // validity window belongs to the pending consent exchange.
        const received=Date.parse(proof.receivedAt);
        const reply=getVerifiedPersistedJobsEventMessageText(proof);
        return proof.inboundEventId!==pending.request_inbound_event_id &&
          received>=Date.parse(pending.created_at) && received<Date.parse(pending.expires_at) &&
          reply.replace(/[a-z]/gu,c=>c.toUpperCase())===REPLY_PHRASE;
      }
      // The first eligible Jobs proposal starts the consent exchange; a
      // candidate record does not exist until that exchange is accepted.
      // Later proposals are routed here only after consent has created an
      // active candidate, so the handler can treat them as CV-intake answers.
      return isJobsProposal;
    },

    async handle(interpretationId,{sensitiveData=false}={}) {
      const proof=await persistedEventResolver.resolve(interpretationId);
      if (!proof) return Object.freeze({status:"blocked"});
      const ownerUserId=proof.ownerUserId;
      const accepted=await consentFlow.recoverAccepted({identityContext:proof});
      if (accepted) {
        await enrollment.enroll({identityContext:proof,consentEvidence:accepted});
        await enqueueText(proof,ENROLLED_ACK,"jobs:"+proof.inboundEventId+":reply");
        return Object.freeze({status:"handled",kind:"consent_recovery"});
      }

      const candidate=await candidateRepository.getByOwner(ownerUserId);
      if (candidate) {
        if (candidate.consentRequestId==="jobs-consent-"+proof.inboundEventId) {
          return Object.freeze({status:"handled",kind:"consent_origin_replay"});
        }
        if (candidate.candidateStatus!=="ACTIVE" || candidate.consentStatus!=="ACTIVE") {
          await enqueueText(proof,PAUSED,"jobs:"+proof.inboundEventId+":reply");
          return Object.freeze({status:"handled",kind:"paused"});
        }
        const answer=getVerifiedPersistedJobsEventMessageText(proof);
        if (typeof answer!=="string" || !answer.trim()) return Object.freeze({status:"blocked"});
        if (sensitiveData || /\b(password|passcode|passphrase|pin|otp|one[- ]time code|verification code|security code|cvv|cvc|card number|banking password|login code)\b/iu.test(answer)) {
          await enqueueText(proof,"Please do not send passwords, PINs, OTPs, card details or banking credentials. Keep those directly with the relevant authority or service.","jobs:"+proof.inboundEventId+":reply");
          return Object.freeze({status:"handled",kind:"sensitive_data_rejected"});
        }
        const payloadId="jobs-cv-"+(await sha256Hex(proof.inboundEventId));
        await payloadLifecycle.create({
          identityContext:proof,purpose:"IN_PROGRESS_CV_ANSWERS",payloadId,
          plaintext:JSON.stringify({v:1,inboundEventId:proof.inboundEventId,receivedAt:proof.receivedAt,answer})
        });
        await enqueueText(proof,ANSWER_ACK,"jobs:"+proof.inboundEventId+":reply");
        return Object.freeze({status:"handled",kind:"cv_answer"});
      }

      const pending=await consentRepository.getPendingByOwner(ownerUserId,PURPOSE);
      if (pending && Date.parse(pending.expires_at)<=Date.parse(clock.now())) {
        await consentRepository.expirePending({requestId:pending.request_id,ownerUserId,expiredAt:clock.now()});
        await enqueueText(proof,"Your CV consent request has expired. Start CV intake again if you still want to continue.","jobs:"+proof.inboundEventId+":reply");
        return Object.freeze({status:"handled",kind:"consent_expired"});
      }
      if (pending && Number(pending.failed_attempts)>=3) {
        await enqueueText(proof,CONSENT_LIMIT,"jobs:"+proof.inboundEventId+":reply");
        return Object.freeze({status:"handled",kind:"consent_limit"});
      }
      const request=await consentFlow.getCurrentRequest({identityContext:proof});
      if (request) {
        if (proof.inboundEventId===request.requestInboundEventId) {
          await queueNotice(proof,request);
          return Object.freeze({status:"handled",kind:"consent_requested"});
        }
        const sent=await verifyNoticeSent({request,identityContext:proof});
        if (!sent) {
          await queueNotice(proof,request);
          if (proof.inboundEventId===request.requestInboundEventId) {
            return Object.freeze({status:"handled",kind:"consent_requested"});
          }
          await enqueueText(proof,NOTICE_WAIT,"jobs:"+proof.inboundEventId+":reply");
          return Object.freeze({status:"handled",kind:"notice_pending"});
        }
        try {
          const evidence=await consentFlow.accept({identityContext:proof,request,displayedText:request.noticeText});
          await enrollment.enroll({identityContext:proof,consentEvidence:evidence});
          await enqueueText(proof,ENROLLED_ACK,"jobs:"+proof.inboundEventId+":reply");
          return Object.freeze({status:"handled",kind:"enrolled"});
        } catch(error) {
          if (/Exact consent phrase is required/u.test(String(error?.message||error))) {
            const latest=await consentRepository.getPendingByOwner(ownerUserId,PURPOSE);
            const text=Number(latest?.failed_attempts)>=3?CONSENT_LIMIT:CONSENT_PROMPT;
            await enqueueText(proof,text,"jobs:"+proof.inboundEventId+":reply");
            return Object.freeze({status:"handled",kind:"consent_rejected"});
          }
          throw error;
        }
      }

      if (pending) return Object.freeze({status:"handled",kind:"consent_unavailable"});
      const newRequest=await consentFlow.createRequest({
        identityContext:proof,requestId:"jobs-consent-"+proof.inboundEventId
      });
      await queueNotice(proof,newRequest);
      return Object.freeze({status:"handled",kind:"consent_requested"});
    }
  });
}
