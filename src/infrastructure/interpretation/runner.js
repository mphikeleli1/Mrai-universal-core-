import { measureInput } from "../../core/interpretation/input-measure.js";
import { validateInterpretation, classifyOutputEnvelope, OUTPUT_KEYS, OUTPUT_KINDS, OUTPUT_CONFIDENCE, OUTPUT_LIMITS } from "../../core/interpretation/output-schema.js";
import { nextAttempt, ATTEMPT_SEQUENCE } from "../../core/interpretation/attempt-policy.js";
import { PROMPT_VERSION, PROMPT_SHA256, buildPromptV4 } from "../../core/interpretation/prompts/v4.js";
import { isInterpreterPort, isUsageGate } from "../../core/ports/interpretation.js";
import { CAPABILITY_CATALOGUE } from "../../core/capabilities/catalogue.v1.js";
import { isReasonCode } from "../../core/interpretation/reason-codes.js";
import { MIN_INTERPRETATION_OUTPUT_TOKENS } from "../../core/usage/cost-constants.js";

export const LOCAL_UNSUPPORTED_RESULT = Object.freeze({
  v:1,kind:"unsupported",language:"und",summary:"Unsupported content type",
  capability_id:null,clarification:null,confidence:"high",flags:Object.freeze([])
});
function reasonForValidation(reason) {
  return ["UNKNOWN_CAPABILITY","PROPOSE_WITHOUT_CAPABILITY","CLARIFY_WITHOUT_QUESTION"].includes(reason) ? reason : "SCHEMA_INVALID";
}
function extractJson(raw) {
  if (typeof raw !== "string") return { text:"", fenced:false };
  const trimmed = raw.trim();
  const match = trimmed.match(/^\x60\x60\x60(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60$/u);
  return match ? { text:match[1].trim(), fenced:true } : { text:trimmed, fenced:false };
}
function classifyFencedOutput(raw) {
  if (typeof raw !== "string" || !raw.includes("```")) return null;
  const markers = [...raw.matchAll(/```/gu)].map(match => match.index);
  if (markers.length >= 4) return "multiple_fences";
  if (markers.length === 1) return "unclosed";
  if (markers.length !== 2) return "multiple_fences";
  const [open, close] = markers;
  if (raw.slice(0,open).trim() || raw.slice(close+3).trim()) return "text_outside";
  const lineEnd = raw.indexOf("\n",open+3);
  if (lineEnd < 0 || lineEnd > close) return "empty_inside";
  const language = raw.slice(open+3,lineEnd).trim();
  if (language && language !== "json") return "non_json_inside";
  const inside = raw.slice(lineEnd+1,close).trim();
  if (!inside) return "empty_inside";
  try { JSON.parse(inside); return null; } catch { return "non_json_inside"; }
}
function parseRaw(raw, registry) {
  const extracted = extractJson(raw);
  if (!extracted.text) {
    const fenceSubClass=classifyFencedOutput(raw);
    return { valid:false, reason:"SCHEMA_INVALID", diagnosticReason:"SCHEMA_INVALID",
      failureClass:fenceSubClass ? "fenced" : "empty", failureSubClass:fenceSubClass };
  }
  let parsed;
  try { parsed=JSON.parse(extracted.text); }
  catch {
    const fenceSubClass=classifyFencedOutput(raw);
    return { valid:false, reason:"SCHEMA_INVALID", diagnosticReason:"SCHEMA_INVALID",
      failureClass:fenceSubClass ? "fenced" : "other",
      failureSubClass:fenceSubClass || classifyOutputEnvelope(raw) };
  }
  const checked=validateInterpretation(parsed,{registry});
  if (checked.valid) return checked;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {
    valid:false, reason:reasonForValidation(checked.reason), diagnosticReason:checked.reason, detail:checked.detail,
    failureClass:"other", failureSubClass:"not_object"
  };
  const keys = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed).sort() : [];
  const expected = [...OUTPUT_KEYS].sort();
  let failureClass = "other";
  if (keys.length !== expected.length || keys.some((key,index)=>key !== expected[index])) failureClass="key_mismatch";
  else if (parsed && ((typeof parsed.summary==="string" && Array.from(parsed.summary).length>OUTPUT_LIMITS.summary) ||
    (typeof parsed.language==="string" && Array.from(parsed.language).length>OUTPUT_LIMITS.language) ||
    (typeof parsed.clarification==="string" && Array.from(parsed.clarification).length>OUTPUT_LIMITS.clarificationMax))) failureClass="length_exceeded";
  else if (["UNKNOWN_CAPABILITY","PROPOSE_WITHOUT_CAPABILITY","CLARIFY_WITHOUT_QUESTION"].includes(checked.reason) ||
    (parsed && !OUTPUT_KINDS.includes(parsed.kind)) || (parsed && !OUTPUT_CONFIDENCE.includes(parsed.confidence))) failureClass="enum_invalid";
  return { valid:false, reason:reasonForValidation(checked.reason), diagnosticReason:checked.reason, detail:checked.detail,
    failureClass, failureSubClass:failureClass === "fenced" ? classifyFencedOutput(raw)
      : failureClass === "other" ? (extracted.fenced ? "other_unknown" : classifyOutputEnvelope(raw)) : null };
}
function safeFinishReason(value) {
  return value === "stop" ? "stop" : value === "length" ? "length" : "other";
}
// EXPERIMENT, remove after the winner is known.
function logModelDiagnostic(response, modelRole) {
  const role = ["primary","primary_retry","fallback"].includes(modelRole) ? modelRole : "unknown";
  const numeric = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : "unknown";
  const reasoningPresent = response?.reasoningPresent === "yes" ? "yes"
    : response?.reasoningPresent === "no" ? "no" : "unknown";
  console.info("AI_MODEL_DIAGNOSTIC role=" + role +
    " prompt_tokens=" + numeric(response?.promptTokens) +
    " total_tokens=" + numeric(response?.totalTokens) +
    " reasoning_tokens=" + numeric(response?.reasoningTokens) +
    " reasoning_present=" + reasoningPresent);
}
function lengthBucket(value) {
  return value === 0 ? "0" : value <= 100 ? "1-100" : value <= 400 ? "101-400" : "401+";
}
export function completionTokensBucket(value) {
  if (!Number.isSafeInteger(value) || value < 0) return "unknown";
  if (value === 0) return "0";
  if (value <= 400) return "1-400";
  if (value <= 1999) return "401-1999";
  return "2000+";
}
function requestedMaxBucket(value) {
  return value === MIN_INTERPRETATION_OUTPUT_TOKENS ? String(value) : "other";
}
function logInvalidOutput(raw, finishReason, failureClass, completionTokens, requestedMaxOutputTokens, failureSubClass=null, diagnosticReason="SCHEMA_INVALID", diagnosticDetail=null) {
  const text = typeof raw === "string" ? raw : "";
  const finish = safeFinishReason(finishReason);
  const classification = finish === "length" ? "finish_length" : failureClass;
  const allowed = ["empty","finish_length","fenced","not_json","key_mismatch","enum_invalid","length_exceeded","other"];
  const code = allowed.includes(classification) ? classification : "other";
  const safeReasons = ["SCHEMA_INVALID","UNKNOWN_CAPABILITY","PROPOSE_WITHOUT_CAPABILITY","CAPABILITY_NOT_ALLOWED","CLARIFY_WITHOUT_QUESTION"];
  const safeDetails = ["V_OBJECT","V_KEYS","V_VERSION","V_KIND","V_LANGUAGE","V_SUMMARY","V_CAPABILITY_TYPE","V_CLARIFICATION","V_CONFIDENCE","V_FLAGS"];
  const reason = safeReasons.includes(diagnosticReason) ? diagnosticReason : "SCHEMA_INVALID";
  const safeSubClasses = ["empty","no_brace","parse_error","text_before_json","text_after_json","multiple_objects","not_object","reasoning_only","other_unknown"];
  const safeFenceSubClasses = ["unclosed","text_outside","multiple_fences","non_json_inside","empty_inside"];
  const subClass = code === "fenced"
    ? (safeFenceSubClasses.includes(failureSubClass) ? failureSubClass : null)
    : code === "other" ? (safeSubClasses.includes(failureSubClass) ? failureSubClass : "other_unknown") : null;
  const detail = safeDetails.includes(diagnosticDetail) ? " detail=" + diagnosticDetail : "";
  const sub = subClass ? " sub=" + subClass : "";
  console.warn("AI_OUTPUT_INVALID class=" + code + " reason=" + reason + detail + sub + " finish=" + finish +
    " requested_max=" + requestedMaxBucket(requestedMaxOutputTokens) +
    " completion_tokens=" + completionTokensBucket(completionTokens) +
    " len_bucket=" + lengthBucket(text.length));
}
const USAGE_DENIAL_REASONS = new Set([
  "ALLOWANCE_EXHAUSTED","COST_CEILING_REACHED","COST_BOUND_UNAVAILABLE",
  "COST_BOUND_INVALID","STALE_GENERATION","GATE_DENIED","USAGE_GATE_UNAVAILABLE"
]);
const INVALID_CLASSES = new Set(["empty","finish_length","fenced","not_json","key_mismatch","enum_invalid","length_exceeded","other"]);
const INVALID_DETAILS = new Set(["V_OBJECT","V_KEYS","V_VERSION","V_KIND","V_LANGUAGE","V_SUMMARY","V_CAPABILITY_TYPE","V_CLARIFICATION","V_CONFIDENCE","V_FLAGS"]);
const INVALID_SUBS = new Set(["unclosed","text_outside","multiple_fences","non_json_inside","empty_inside","empty","no_brace","parse_error","text_before_json","text_after_json","multiple_objects","not_object","reasoning_only","other_unknown"]);
function invalidOutputDiagnostics(failureClass, failureSubClass=null, diagnosticDetail=null, finishReason="other") {
  const classification = safeFinishReason(finishReason) === "length" ? "finish_length" : failureClass;
  const invalidClass = INVALID_CLASSES.has(classification) ? classification : "other";
  const invalidDetail = INVALID_DETAILS.has(diagnosticDetail) ? diagnosticDetail : null;
  const subAllowed = invalidClass === "fenced"
    ? new Set(["unclosed","text_outside","multiple_fences","non_json_inside","empty_inside"])
    : invalidClass === "other" ? INVALID_SUBS : new Set();
  const invalidSub = subAllowed.has(failureSubClass) ? failureSubClass : null;
  return { invalidClass, invalidDetail, invalidSub };
}
// Longest time one AI attempt may take. A new attempt is only started when it could
// still finish before the caller's deadline.
const ATTEMPT_BUDGET_MS = 20000;
function timeoutCall(promise, ms) {
  return new Promise(resolve=>{
    const timer=setTimeout(()=>resolve({outcome:"error",reason:"TIMEOUT"}),ms);
    Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value);},()=>{clearTimeout(timer);resolve({outcome:"error",reason:"TRANSPORT"});});
  });
}

export function createInterpretationRunner({
  jobRepository, interpreterPort, usageGate, payloadSealer, activeSealKeyId,
  clock, idGenerator, contextProvider=null, capabilityRegistry=CAPABILITY_CATALOGUE,
  failureReplyService=null, appEnv="production", enforcement="enforce", enabled
}) {
  if (!jobRepository || typeof jobRepository.findNextPending!=="function" ||
      typeof jobRepository.claim!=="function" || typeof jobRepository.loadInbound!=="function" ||
      typeof jobRepository.complete!=="function" || typeof jobRepository.failFinal!=="function") {
    throw new TypeError("Interpretation job repository is incomplete");
  }
  if (!payloadSealer || typeof payloadSealer.open!=="function" || typeof payloadSealer.seal!=="function" ||
      typeof clock?.now!=="function" || typeof idGenerator?.next!=="function" ||
      typeof activeSealKeyId!=="string" || !activeSealKeyId) throw new TypeError("Sealer, key ID, clock and ID generator are required");
  // Diagnostics are best-effort and must never hold up message interpretation.
  // D1 writes are allowed a small bounded window; a slow write is abandoned by
  // the runner (the underlying D1 promise may still settle independently).
  const RUNNER_DIAGNOSTIC_WRITE_TIMEOUT_MS = 25;
  async function recordRunnerEvent(code) {
    if (typeof jobRepository.recordRunnerEvent !== "function") return;
    let timeout;
    try {
      await Promise.race([
        Promise.resolve().then(() => jobRepository.recordRunnerEvent(code, clock.now())),
        new Promise(resolve => {
          timeout = setTimeout(resolve, RUNNER_DIAGNOSTIC_WRITE_TIMEOUT_MS);
        })
      ]);
    } catch {
      // Diagnostics must not affect the authoritative interpretation path.
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
  function excludeCandidate(excluded,candidate) {
    if(Array.isArray(excluded) && excluded.length<10) {
      excluded.push({jobId:candidate.job_id,generation:candidate.generation});
    }
  }
  async function deferCandidate(candidate, reason, excluded) {
    try {
      await failureReplyService?.enqueueDeferred?.({candidate,reason});
    } catch {
      console.warn("INTERPRETATION_DEFERRED_REPLY_UNAVAILABLE reason="+reason);
    }
    excludeCandidate(excluded,candidate);
    return Object.freeze({status:"deferred",reason});
  }

  return Object.freeze({
    async runOne({excluded=[],deadlineMs=null}={}) {
      await recordRunnerEvent("RUN_INVOKED");
      if (enabled !== "on") {
        await recordRunnerEvent("RUN_DISABLED");
        return Object.freeze({status:"disabled",reason:"DISABLED"});
      }
      const candidate=await jobRepository.findNextPending({excluded});
      if (!candidate) {
        await recordRunnerEvent("NO_PENDING_JOB");
        return Object.freeze({status:"empty"});
      }
      await recordRunnerEvent("JOB_SELECTED");
      if (!isUsageGate(usageGate)) {
        await recordRunnerEvent("GATE_DENIED");
        return await deferCandidate(candidate,"USAGE_GATE_UNAVAILABLE",excluded);
      }
      let reservation;
      try {
        reservation=await usageGate.reserve({
          jobId:candidate.job_id,generation:candidate.generation,
          idempotencyKey:"interp:"+candidate.job_id+":"+candidate.generation,
          ownerUserId:candidate.owner_user_id,appEnv,enforcement
        });
      } catch {
        reservation={allowed:false,reason:"USAGE_GATE_UNAVAILABLE"};
      }
      if (!reservation || reservation.allowed !== true || typeof reservation.reservationId!=="string") {
        await recordRunnerEvent("GATE_DENIED");
        const reason=USAGE_DENIAL_REASONS.has(reservation?.reason) ? reservation.reason : "GATE_DENIED";
        if(reason==="ALLOWANCE_EXHAUSTED" && typeof jobRepository.failPendingFinal==="function") {
          try {
            const failed=await jobRepository.failPendingFinal({candidate,reason});
            if(failed?.status==="failed") return Object.freeze({status:"failed",reason});
            if(failed?.status==="rejected") {
              excludeCandidate(excluded,candidate);
              return Object.freeze({status:"claim_lost"});
            }
          } catch {
            console.warn("INTERPRETATION_FINALIZATION_UNCERTAIN");
            excludeCandidate(excluded,candidate);
            return Object.freeze({status:"deferred",reason:"USAGE_GATE_UNAVAILABLE"});
          }
        }
        if(reason==="STALE_GENERATION") {
          excludeCandidate(excluded,candidate);
          return Object.freeze({status:"claim_lost",reason});
        }
        return await deferCandidate(candidate,reason,excluded);
      }
      const fencingToken=idGenerator.next();
      let operationType="interpretation_text";
      const job=await jobRepository.claim({
        jobId:candidate.job_id,generation:candidate.generation,
        reservationId:reservation.reservationId,fencingToken
      });
      if (!job) {
        await recordRunnerEvent("CLAIM_LOST");
        try { await jobRepository.releaseReservation(usageGate,reservation); } catch {}
        excludeCandidate(excluded,candidate);
        return Object.freeze({status:"claim_lost"});
      }
      await recordRunnerEvent("JOB_CLAIMED");
      let inbound;
      try { inbound=await jobRepository.loadInbound(job.job_id); }
      catch { return await jobRepository.failFinal({job,reason:"PAYLOAD_INVALID",reservation,gate:usageGate,operationType}); }
      if (!inbound || inbound.payload_owner!==job.owner_user_id || inbound.purpose!=="whatsapp-inbound") {
        return await jobRepository.failFinal({job,reason:"PAYLOAD_INVALID",reservation,gate:usageGate,operationType});
      }
      let body;
      try {
        body=JSON.parse(await payloadSealer.open({
          payloadId:inbound.payload_id,ownerUserId:inbound.payload_owner,purpose:inbound.purpose,
          keyId:inbound.key_id,algorithm:inbound.algorithm,nonceB64:inbound.nonce_b64,
          ciphertextB64:inbound.ciphertext_b64,authTagB64:inbound.auth_tag_b64
        }));
      } catch {
        return await jobRepository.failFinal({job,reason:"PAYLOAD_INVALID",reservation,gate:usageGate,operationType});
      }
      let result;
      if (body?.type==="location" || body?.type==="unsupported") {
        operationType="local_result";
        result=LOCAL_UNSUPPORTED_RESULT;
        const reason=body.type==="location" ? "LOCATION_NOT_INTERPRETED" : "UNSUPPORTED_CONTENT_TYPE";
        await jobRepository.appendAttempt({
          attemptId:idGenerator.next(),jobId:job.job_id,attemptNumber:job.attempt_count+1,fencingToken:job.fencing_token,
          modelRole:"none",modelId:"none",promptVersion:PROMPT_VERSION,promptSha256:PROMPT_SHA256,
          outcome:"local",reasonCode:reason,attemptedAt:clock.now()
        });
      } else if (body?.type==="text" && typeof body.text==="string") {
        const measured=measureInput(body.text);
        if (!measured.ok) return await jobRepository.failFinal({job,reason:measured.reason,reservation,gate:usageGate,operationType});
        if (!isInterpreterPort(interpreterPort)) return await jobRepository.failFinal({job,reason:"PROVIDER_ERROR",reservation,gate:usageGate,operationType});
        let promptContext=null;
        if (typeof contextProvider?.getContext==="function") {
          try { promptContext=await contextProvider.getContext({ownerUserId:job.owner_user_id}); } catch { promptContext=null; }
        }
        const promptVersion=PROMPT_VERSION;
        const promptSha256=PROMPT_SHA256;
        const makePrompt=text=>buildPromptV4(text,capabilityRegistry,promptContext);
        let completed=false;
        for (let index=0;index<ATTEMPT_SEQUENCE.length;index++) {
          const role=ATTEMPT_SEQUENCE[index];
          // Fast path only: if the next attempt could not finish before the deadline, hand the job
          // back now so the scheduled sweep can retry it soon, instead of being cut off mid-attempt.
          if (index>0 && Number.isFinite(deadlineMs) && typeof jobRepository.releaseForRetry==="function" &&
              Date.now()+ATTEMPT_BUDGET_MS>deadlineMs) {
            let released=null;
            try { released=await jobRepository.releaseForRetry({job,reservation,gate:usageGate,operationType}); }
            catch { console.warn("INTERPRETATION_RELEASE_UNAVAILABLE"); }
            if (released?.status==="released") {
              const nextGeneration=Number.isSafeInteger(job.generation) ? job.generation+1 : candidate.generation+1;
              if (Array.isArray(excluded) && excluded.length<10) excluded.push({jobId:job.job_id,generation:nextGeneration});
              return Object.freeze({status:"released"});
            }
            excludeCandidate(excluded,candidate);
            return released
              ? Object.freeze({status:"claim_lost"})
              : Object.freeze({status:"deferred",reason:"RELEASE_UNAVAILABLE"});
          }
          let response;
          let durationMs=null;
          const attemptStartedAt=Date.now();
          try {
            response=await timeoutCall(interpreterPort.interpret({
              prompt:makePrompt(measured.text),modelRole:role,maxOutputTokens:MIN_INTERPRETATION_OUTPUT_TOKENS,timeoutMs:20000,reservation
            }),20000);
          } catch { response={outcome:"error",reason:"TRANSPORT"}; }
          durationMs=Math.min(600000,Math.max(0,Math.trunc(Date.now()-attemptStartedAt)));
          logModelDiagnostic(response,role);
          let validation=null, attemptOutcome, reasonCode=null, invalidDiagnostics=null;
          if (response?.outcome==="ok") {
            validation=parseRaw(response.raw,capabilityRegistry);
            if (validation.valid) {
              attemptOutcome="valid"; result=validation.value;
              console.info("AI_OUTPUT_VALID finish=" + safeFinishReason(response.finishReason) +
                " requested_max=" + requestedMaxBucket(response.requestedMaxOutputTokens) +
                " completion_tokens=" + completionTokensBucket(response.completionTokens));
            } else {
              attemptOutcome="invalid"; reasonCode=validation.reason;
              invalidDiagnostics=invalidOutputDiagnostics(validation.failureClass,validation.failureSubClass,validation.detail,response.finishReason);
              logInvalidOutput(response.raw,response.finishReason,validation.failureClass,response.completionTokens,response.requestedMaxOutputTokens,validation.failureSubClass,validation.diagnosticReason,validation.detail);
            }
          } else {
            const reason=response?.reason;
            if (reason === "TIMEOUT" || reason === "TRANSPORT") {
              const safeRole = ["primary","primary_retry","fallback"].includes(role) ? role : "unknown";
              console.warn("AI_ATTEMPT_FAILED role=" + safeRole + " reason=" + reason);
            }
            if (reason === "EMPTY") {
              invalidDiagnostics=invalidOutputDiagnostics("empty",null,null,response?.finishReason);
              logInvalidOutput("",response?.finishReason,"empty",response?.completionTokens,response?.requestedMaxOutputTokens);
            } else if (response?.finishReason === "length") {
              invalidDiagnostics=invalidOutputDiagnostics("other",null,null,response.finishReason);
              logInvalidOutput("",response.finishReason,"other",response?.completionTokens,response?.requestedMaxOutputTokens);
            }
            attemptOutcome=({TIMEOUT:"timeout",TRANSPORT:"transport",PROVIDER_5XX:"provider_5xx",PROVIDER_4XX:"provider_4xx",EMPTY:"empty"})[reason] || "transport";
            reasonCode=isReasonCode(response?.reasonCode) ? response.reasonCode : (reason==="TIMEOUT" ? "PROVIDER_TIMEOUT" : reason==="PROVIDER_4XX" ? "PROVIDER_ERROR" : reason==="EMPTY" ? "SCHEMA_INVALID" : "PROVIDER_ERROR");
          }
          await jobRepository.appendAttempt({
            attemptId:idGenerator.next(),jobId:job.job_id,attemptNumber:job.attempt_count+index+1,
            fencingToken:job.fencing_token,modelRole:role,modelId:String(response?.modelId || interpreterPort.modelId || "unknown"),
            promptVersion,promptSha256,outcome:attemptOutcome,
            reasonCode,attemptedAt:clock.now(),
            invalidClass:invalidDiagnostics?.invalidClass ?? null,
            invalidDetail:invalidDiagnostics?.invalidDetail ?? null,
            invalidSub:invalidDiagnostics?.invalidSub ?? null,
            durationMs
          });
          const decision=nextAttempt({
            outcome:attemptOutcome==="valid" ? "valid" : "error",
            reason:validation && !validation.valid ? validation.reason : (response?.reason || "TRANSPORT"),
            statusCode:response?.statusCode,
            attemptIndex:index
          });
          if (decision.action==="done") { completed=true; break; }
          if (decision.action==="fail") return await jobRepository.failFinal({job,reason:decision.reason,reservation,gate:usageGate,operationType});
        }
        if (!completed) return await jobRepository.failFinal({job,reason:"ATTEMPTS_EXHAUSTED",reservation,gate:usageGate,operationType});
      } else {
        return await jobRepository.failFinal({job,reason:"UNSUPPORTED_CONTENT_TYPE",reservation,gate:usageGate,operationType});
      }
      const checked=validateInterpretation(result,{registry:capabilityRegistry});
      if (!checked.valid) return await jobRepository.failFinal({job,reason:checked.reason,reservation,gate:usageGate,operationType});
      const payloadId=idGenerator.next();
      let sealed;
      try {
        sealed=await payloadSealer.seal({
          ownerUserId:job.owner_user_id,payloadId,purpose:"interpretation-result",
          plaintext:JSON.stringify(checked.value),keyId:activeSealKeyId
        });
      } catch { return await jobRepository.failFinal({job,reason:"PAYLOAD_INVALID",reservation,gate:usageGate,operationType}); }
      return await jobRepository.complete({
        job,interpretationId:idGenerator.next(),payload:sealed,result:checked.value,reservation,gate:usageGate,operationType
      });
    }
  });
}
