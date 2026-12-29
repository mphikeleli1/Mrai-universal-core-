import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCloudflareAiInterpreter } from "../src/infrastructure/interpretation/cloudflare-ai-interpreter.js";
import { createInterpretationRunner } from "../src/infrastructure/interpretation/runner.js";
import { MIN_INTERPRETATION_OUTPUT_TOKENS } from "../src/core/usage/cost-constants.js";
import { nextAttempt } from "../src/core/interpretation/attempt-policy.js";
import { validateInterpretation } from "../src/core/interpretation/output-schema.js";
import { denyAllGate, unmeteredGate } from "../src/infrastructure/interpretation/usage-gates.js";

const PRIMARY = "@cf/google/gemma-4-26b-a4b-it";
const valid = {v:1,kind:"informational",language:"en",summary:"A safe summary",capability_id:null,clarification:null,confidence:"medium",flags:[]};

function realGate() {
  return {
    async reserve() { return {allowed:true,status:"HELD",reservationId:"held-1"}; },
    prepareCommit() { return []; },
    prepareRelease() { return []; },
    reservationGuard(reservation) {
      return {sql:"EXISTS(SELECT 1 FROM usage_reservations r WHERE r.reservation_id=? AND r.status='HELD')",params:reservation.reservationId === "held-1" ? [reservation.reservationId] : []};
    }
  };
}
function make({primary=PRIMARY,fallback=PRIMARY,aiRun=async()=>({choices:[{message:{content:JSON.stringify(valid)}}]}),gate=realGate(),enforcement="enforce"}={}) {
  const calls=[];
  const env={USAGE_ENFORCEMENT:enforcement,AI_PRIMARY_MODEL:primary,AI_FALLBACK_MODEL:fallback,
    AI:{async run(model,input){calls.push({model,input});return aiRun(model,input);}}};
  return {interpreter:createCloudflareAiInterpreter({env,usageGate:gate,enforcement}),calls,env};
}
const held={allowed:true,status:"HELD",reservationId:"held-1"};

test("GLM request uses the old repository's messages shape and bounded max_tokens",async()=>{
  const h=make({primary:"@cf/zai-org/glm-4.7-flash",fallback:"@cf/zai-org/glm-4.7-flash",
    aiRun:async()=>({response:JSON.stringify(valid),usage:{prompt_tokens:321,completion_tokens:1234,total_tokens:1555}})});
  assert.equal(h.interpreter.modelId,"@cf/zai-org/glm-4.7-flash");
  const result=await h.interpreter.interpret({prompt:"interpret this",modelRole:"primary",maxOutputTokens:MIN_INTERPRETATION_OUTPUT_TOKENS,reservation:held});
  assert.equal(result.raw,JSON.stringify(valid));
  assert.equal(result.finishReason,"other");
  assert.equal(result.promptTokens,321);
  assert.equal(result.completionTokens,1234);
  assert.equal(result.totalTokens,1555);
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].model,"@cf/zai-org/glm-4.7-flash");
  assert.deepEqual(h.calls[0].input,{messages:[{role:"user",content:"interpret this"}],max_tokens:2000});
  assert.equal(Object.hasOwn(h.calls[0].input,"max_completion_tokens"),false);
  assert.equal(Object.hasOwn(h.calls[0].input,"response_format"),false);
});

test("numeric usage and reasoning diagnostics are extracted without exposing content",async()=>{
  const h=make({aiRun:async()=>({usage:{prompt_tokens:321,total_tokens:1555,completion_tokens:1234,
    completion_tokens_details:{reasoning_tokens:234}},choices:[{message:{
      content:JSON.stringify(valid),reasoning:"private reasoning must never be logged"
    },finish_reason:"stop"}]})});
  const result=await h.interpreter.interpret({prompt:"private prompt",modelRole:"primary",reservation:held});
  assert.equal(result.promptTokens,321);
  assert.equal(result.totalTokens,1555);
  assert.equal(result.completionTokens,1234);
  assert.equal(result.reasoningTokens,234);
  assert.equal(result.reasoningPresent,"yes");
  assert.equal(JSON.stringify(result).includes("private reasoning"),false);
  assert.equal(JSON.stringify(result).includes("private prompt"),false);
});

test("all three Core attempts use the same GLM model and one bounded messages request shape",async()=>{
  const glm="@cf/zai-org/glm-4.7-flash";
  const h=make({primary:glm,fallback:glm});
  for(const modelRole of ["primary","primary_retry","fallback"]){
    const result=await h.interpreter.interpret({prompt:"p",modelRole,maxOutputTokens:MIN_INTERPRETATION_OUTPUT_TOKENS,reservation:held});
    assert.equal(result.modelId,glm);
    assert.equal(result.requestedMaxOutputTokens,2000);
  }
  assert.deepEqual(h.calls.map(call=>call.model),[glm,glm,glm]);
  assert.deepEqual(h.calls.map(call=>call.input),Array.from({length:3},()=>({
    messages:[{role:"user",content:"p"}],max_tokens:2000
  })));
  assert.ok(h.calls.every(call=>call.input.max_completion_tokens === undefined),
    "never send both token-limit parameters");
});

test("malformed model text is returned for Core validation and never executed",async()=>{
  const h=make({aiRun:async()=>({choices:[{message:{content:"{not-json"}}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.outcome,"ok");
  assert.equal(result.raw,"{not-json");
  assert.throws(()=>JSON.parse(result.raw),SyntaxError);
});

test("Gemma chat-completion response content is extracted exactly",async()=>{
  const h=make({aiRun:async()=>({id:"generated",object:"chat.completion",choices:[{index:0,message:{role:"assistant",content:JSON.stringify(valid),refusal:null},finish_reason:"stop"}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.raw,JSON.stringify(valid));
  assert.equal(result.outcome,"ok");
});

test("GLM chat-completion choices capture finish reason and usage",async()=>{
  const glm="@cf/zai-org/glm-4.7-flash";
  const h=make({primary:glm,fallback:glm,aiRun:async()=>({
    choices:[{message:{role:"assistant",content:JSON.stringify(valid)},finish_reason:"stop"}],
    usage:{prompt_tokens:321,completion_tokens:1234,total_tokens:1555}
  })});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.raw,JSON.stringify(valid));
  assert.equal(result.finishReason,"stop");
  assert.equal(result.promptTokens,321);
  assert.equal(result.completionTokens,1234);
  assert.equal(result.totalTokens,1555);
});

test("array text content is extracted without accepting unrelated parts",async()=>{
  const h=make({aiRun:async()=>({choices:[{message:{content:[{type:"text",text:JSON.stringify(valid)}]}}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.raw,JSON.stringify(valid));
});

test("empty model response is classified as EMPTY",async()=>{
  const h=make({aiRun:async()=>({choices:[{message:{content:""}}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"EMPTY");
});

test("reasoning-only response envelope is EMPTY and never becomes model answer",async()=>{
  const reasoning="private chain of thought must never become the answer";
  const h=make({aiRun:async()=>({
    choices:[{message:{content:null,reasoning},finish_reason:"length"}],
    usage:{prompt_tokens:20,completion_tokens:16,total_tokens:36}
  })});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.outcome,"error");
  assert.equal(result.reason,"EMPTY");
  assert.equal(result.finishReason,"length");
  assert.equal(result.promptTokens,20);
  assert.equal(result.completionTokens,16);
  assert.equal(result.totalTokens,36);
  assert.equal(JSON.stringify(result).includes(reasoning),false);
});

test("provider 4xx, quota 429, 5xx and transport failures map to retry outcomes",async()=>{
  for(const [error,reason,statusCode] of [
    [{status:400},"PROVIDER_4XX",400],[{status:429},"PROVIDER_4XX",429],
    [{status:503},"PROVIDER_5XX",503],[new Error("network unavailable"),"TRANSPORT",undefined]
  ]){
    const h=make({aiRun:async()=>{throw error;}});
    const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
    assert.equal(result.reason,reason);
    if(statusCode!==undefined) assert.equal(result.statusCode,statusCode);
  }
});


test("allowlisted Workers AI error codes are reduced to fixed safe reason codes",async()=>{
  const cases=[
    ["3036",429,"PROVIDER_4XX"],["3040",429,"PROVIDER_4XX"],
    ["5004",400,"PROVIDER_4XX"],["5005",405,"PROVIDER_4XX"],
    ["5007",400,"PROVIDER_4XX"],["5016",403,"PROVIDER_4XX"],
    ["5018",403,"PROVIDER_4XX"],["5019",405,"PROVIDER_4XX"],
    ["5028",410,"PROVIDER_4XX"],["5035",403,"PROVIDER_4XX"]
  ];
  for(const [code,status,coarseReason] of cases){
    const h=make({aiRun:async()=>{throw Object.assign(
      new Error("Cloudflare error "+code+": private user text token=secret-value"),{status}
    );}});
    const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
    assert.equal(result.reasonCode,"PROVIDER_ERROR_"+code);
    assert.equal(result.reason,coarseReason);
    assert.equal(result.statusCode,status);
    assert.equal(JSON.stringify(result).includes("private user text"),false);
    assert.equal(JSON.stringify(result).includes("secret-value"),false);
    assert.equal(JSON.stringify(result).includes("Cloudflare error"),false);
  }
});

test("unlisted numeric provider codes remain safe and never leak message text",async()=>{
  const h=make({aiRun:async()=>{throw new Error("Cloudflare 5999: user text account-token=abc123");}});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"TRANSPORT");
  assert.equal(result.reasonCode,"PROVIDER_ERROR_5999");
  assert.equal(JSON.stringify(result).includes("user text"),false);
  assert.equal(JSON.stringify(result).includes("abc123"),false);
});

test("structured provider failure without HTTP status preserves transport retry classification",async()=>{
  const h=make({aiRun:async()=>({success:false,errors:[{code:5006,message:"private user content"}]})});
  const lines=[];
  const original=console.warn;
  console.warn=(line)=>lines.push(line);
  try {
    const result=await h.interpreter.interpret({prompt:"private prompt",modelRole:"primary",reservation:held});
    assert.equal(result.reason,"TRANSPORT");
    assert.equal(result.reasonCode,"PROVIDER_ERROR_5006");
    assert.equal(result.statusCode,undefined);
    assert.equal(nextAttempt({outcome:"error",reason:result.reason,attemptIndex:0}).action,"retry");
    assert.match(lines[0],new RegExp("^AI_RUN_FAILED model="+PRIMARY+" role=primary code=5006 status=none reason=TRANSPORT duration_ms=\\d+ name=other$"));
    assert.doesNotMatch(lines.join(" "),/private|prompt|content/);
  } finally { console.warn=original; }
});

test("HTTP status reason codes preserve any valid 4xx or 5xx status",async()=>{
  const h=make({aiRun:async()=>({success:false,status:418,errors:[{message:"private"}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"PROVIDER_4XX");
  assert.equal(result.reasonCode,"PROVIDER_ERROR_HTTP_418");
  assert.equal(result.statusCode,418);
});

test("nested HTTP status remains transport and preserves the existing retry path",async()=>{
  const h=make({aiRun:async()=>({success:false,errors:[{status:400,message:"private details"}]})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"TRANSPORT");
  assert.equal(result.statusCode,undefined);
  assert.equal(result.reasonCode,"PROVIDER_ERROR_UNKNOWN");
  assert.equal(nextAttempt({outcome:"error",reason:result.reason,attemptIndex:0}).action,"retry");
});

test("string HTTP status is ignored and remains a transport failure",async()=>{
  const h=make({aiRun:async()=>{throw Object.assign(new Error("private details"),{status:"429"});}});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"TRANSPORT");
  assert.equal(result.statusCode,undefined);
  assert.equal(result.reasonCode,"PROVIDER_ERROR_UNKNOWN");
  assert.equal(JSON.stringify(result).includes("private details"),false);
});

test("HTTP status without a provider code maps to a fixed status reason",async()=>{
  const h=make({aiRun:async()=>{throw Object.assign(new Error("private details"),{status:429});}});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.equal(result.reason,"PROVIDER_4XX");
  assert.equal(result.statusCode,429);
  assert.equal(result.reasonCode,"PROVIDER_ERROR_HTTP_429");
  assert.equal(JSON.stringify(result).includes("private details"),false);
});

test("structured provider code is preferred and unknown numeric codes stay unknown",async()=>{
  for(const [code,expected] of [[3036,"PROVIDER_ERROR_3036"],[3040,"PROVIDER_ERROR_3040"],[7777,"PROVIDER_ERROR_UNKNOWN"]]){
    const h=make({aiRun:async()=>({success:false,status:429,errors:[{code,message:"never persist this"}]})});
    // Exercise the numeric error-code path independently of the thrown-message path.
    const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
    assert.equal(result.reasonCode,expected);
  }
});

test("no call occurs without the exact held reservation and real UsageGate SQL guard",async()=>{
  const h=make();
  assert.equal((await h.interpreter.interpret({prompt:"p",modelRole:"primary"})).reason,"GATE_DENIED");
  assert.equal((await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:{...held,reservationId:"other"}})).reason,"GATE_DENIED");
  assert.equal(h.calls.length,0);
});

test("adapter construction rejects missing enforcement, deny-all and unmetered gates",()=>{
  const env={AI_PRIMARY_MODEL:PRIMARY,AI_FALLBACK_MODEL:PRIMARY,AI:{run:async()=>({})}};
  assert.throws(()=>createCloudflareAiInterpreter({env,usageGate:realGate(),enforcement:"off"}),/enforced commercial usage/);
  assert.throws(()=>createCloudflareAiInterpreter({env,usageGate:denyAllGate,enforcement:"enforce"}),/D1 UsageGate/);
  assert.throws(()=>createCloudflareAiInterpreter({env,usageGate:unmeteredGate,enforcement:"enforce"}),/D1 UsageGate/);
});

test("missing or invalid model vars fail closed without calling AI",async()=>{
  for(const [primary,fallback] of [[null,null],[PRIMARY,null],[PRIMARY,"bad model id"]]){
    const h=make({primary,fallback});
    const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
    assert.equal(result.outcome,"error");
    assert.equal(result.reason,"CONFIGURATION");
    assert.equal(result.modelId,"unconfigured");
    assert.equal(h.calls.length,0);
  }
});

test("JSON schema preserves the validator's closed v1 fields and enums",async()=>{
  const schema=JSON.parse(await readFile(new URL("../src/core/interpretation/output-schema.json",import.meta.url),"utf8"));
  assert.equal(validateInterpretation(valid).valid,true);
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.required,Object.keys(valid));
  assert.deepEqual(schema.properties.kind.enum,["propose","clarify","informational","unsupported","refuse"]);
  assert.deepEqual(schema.properties.confidence.enum,["low","medium","high"]);
  assert.deepEqual(schema.properties.flags.items.enum,["approval_attempt","sensitive_data","possible_injection","multi_intent","emergency"]);
  assert.equal(validateInterpretation({...valid,extra:true}).valid,false);
});

test("adapter source contains no hard-coded provider model identifier",async()=>{
  const source=await readFile(new URL("../src/infrastructure/interpretation/cloudflare-ai-interpreter.js",import.meta.url),"utf8");
  assert.equal(source.includes("@cf/"), false);
});

test("Wrangler declares only the AI binding for Workers AI and keeps local resources",async()=>{
  const config=JSON.parse(await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  assert.deepEqual(config.ai,{binding:"AI"});
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.equal(config.d1_databases[0].database_id,"00000000-0000-0000-0000-000000000001");
});


test("numeric provider codes outside behaviour mapping persist as safe reason codes", async () => {
  const h=make({aiRun:async()=>{throw Object.assign(new Error("private user text"),{code:5006});}});
  const lines=[];
  const original=console.warn;
  console.warn=(line)=>lines.push(line);
  try {
    const result=await h.interpreter.interpret({prompt:"private prompt",modelRole:"primary",reservation:held});
    assert.equal(result.reasonCode,"PROVIDER_ERROR_5006");
    assert.match(lines[0],new RegExp("^AI_RUN_FAILED model="+PRIMARY+" role=primary code=5006 status=none reason=TRANSPORT duration_ms=\\d+ name=Error$"));
    assert.equal(JSON.stringify(result).includes("private user text"),false);
    assert.doesNotMatch(lines.join(" "),/private|prompt/);
  } finally { console.warn=original; }
});

test("malformed provider code formats map to UNKNOWN and fixed allowlisted log names", async () => {
  for (const code of [500,50000,"bad-code"]) {
    const h=make({aiRun:async()=>{throw Object.assign(new TypeError("sensitive body"),{code});}});
    const lines=[];
    const original=console.warn;
    console.warn=(line)=>lines.push(line);
    try {
      const result=await h.interpreter.interpret({prompt:"sensitive prompt",modelRole:"primary",reservation:held});
      assert.equal(result.reasonCode,"PROVIDER_ERROR_UNKNOWN");
      assert.equal(result.reason,"TRANSPORT");
      assert.match(lines[0],new RegExp("^AI_RUN_FAILED model="+PRIMARY+" role=primary code=none status=none reason=TRANSPORT duration_ms=\\d+ name=TypeError$"));
      assert.doesNotMatch(lines.join(" "),/sensitive|body|prompt/);
    } finally { console.warn=original; }
  }
});


test("preserves the provider finish-length signal without exposing model output",async()=>{
  const h=make({aiRun:async()=>({choices:[{finish_reason:"length",message:{content:""}}],usage:{prompt_tokens:20,completion_tokens:2000,total_tokens:2020}})});
  const result=await h.interpreter.interpret({prompt:"p",modelRole:"primary",reservation:held});
  assert.deepEqual(result,{outcome:"error",reason:"EMPTY",modelId:PRIMARY,finishReason:"length",requestedMaxOutputTokens:MIN_INTERPRETATION_OUTPUT_TOKENS,reasoningPresent:"no",promptTokens:20,completionTokens:2000,totalTokens:2020});
});


// EXPERIMENT, remove after the winner is known.
test("runner diagnostic logs never contain prompt or model output and retries share one identical reservation bound",async()=>{
  const promptSentinel="PROMPT_SENTINEL_DO_NOT_LOG";
  const outputSentinel="MODEL_OUTPUT_SENTINEL_DO_NOT_LOG";
  const reservation={allowed:true,status:"HELD",reservationId:"held-log-test"};
  const reserveCalls=[];
  const interpreterCalls=[];
  const info=[];
  const warn=[];
  const originalInfo=console.info;
  const originalWarn=console.warn;
  const usageGate={
    async reserve(input){reserveCalls.push(input);return reservation;},
    prepareCommit(){return [];},
    prepareRelease(){return [];},
    reservationGuard(){return {sql:"SELECT 1 FROM usage_reservations WHERE status='HELD' AND reservation_id=?",params:[reservation.reservationId]};}
  };
  const jobRepository={
    async findNextPending(){return {job_id:"job-log-test",generation:1,owner_user_id:"owner-log-test"};},
    async claim(){return {job_id:"job-log-test",owner_user_id:"owner-log-test",attempt_count:0,fencing_token:"fence-log-test"};},
    async loadInbound(){return {payload_id:"payload-log-test",payload_owner:"owner-log-test",purpose:"whatsapp-inbound",key_id:"key",algorithm:"AES-GCM",nonce_b64:"n",ciphertext_b64:"c",auth_tag_b64:"t"};},
    async appendAttempt(){},
    async complete(){return {status:"completed"};},
    async failFinal({reason}){return {status:"failed",reason};},
    async recordRunnerEvent(){}
  };
  const runner=createInterpretationRunner({
    jobRepository,
    interpreterPort:{
      modelId:"diagnostic-test-model",
      async interpret(args){
        interpreterCalls.push(args);
        return {outcome:"ok",raw:outputSentinel,modelId:"diagnostic-test-model",finishReason:"stop",
          requestedMaxOutputTokens:2000,promptTokens:11,totalTokens:22,reasoningTokens:0,reasoningPresent:"no"};
      }
    },
    usageGate,
    payloadSealer:{async open(){return JSON.stringify({type:"text",text:promptSentinel});},async seal(){throw new Error("not expected");}},
    activeSealKeyId:"key",
    clock:{now(){return 1;}},
    idGenerator:{next(){return "generated-id";}},
    enabled:"on",
    appEnv:"test",
    enforcement:"enforce"
  });
  try {
    console.info=(line)=>info.push(String(line));
    console.warn=(line)=>warn.push(String(line));
    const result=await runner.runOne();
    assert.equal(result.status,"failed");
  } finally {
    console.info=originalInfo;
    console.warn=originalWarn;
  }
  assert.equal(reserveCalls.length,1,"one atomic reservation is shared across all model attempts");
  assert.equal(interpreterCalls.length,3);
  assert.deepEqual(interpreterCalls.map(call=>call.modelRole),["primary","primary_retry","fallback"]);
  assert.ok(interpreterCalls.every(call=>call.maxOutputTokens===2000));
  assert.ok(interpreterCalls.every(call=>call.reservation===reservation));
  const diagnosticLines=[...info,...warn].filter(line=>line.startsWith("AI_MODEL_DIAGNOSTIC")||line.startsWith("AI_OUTPUT_"));
  assert.equal(diagnosticLines.filter(line=>line.startsWith("AI_MODEL_DIAGNOSTIC")).length,3);
  assert.equal(diagnosticLines.filter(line=>line.startsWith("AI_OUTPUT_INVALID")).length,3);
  assert.ok(diagnosticLines.every(line=>!line.includes(promptSentinel)&&!line.includes(outputSentinel)));
  assert.ok(diagnosticLines.every(line=>/^AI_MODEL_DIAGNOSTIC role=(primary|primary_retry|fallback) prompt_tokens=\d+ total_tokens=\d+ reasoning_tokens=\d+ reasoning_present=(yes|no|unknown)$/.test(line) ||
    /^AI_OUTPUT_INVALID class=[a-z_]+ reason=(SCHEMA_INVALID|UNKNOWN_CAPABILITY|PROPOSE_WITHOUT_CAPABILITY|CAPABILITY_NOT_ALLOWED|CLARIFY_WITHOUT_QUESTION)(?: sub=[a-z_]+)? finish=(stop|length|other) requested_max=2000 completion_tokens=unknown len_bucket=\d+-\d+\+?$/.test(line)));
});
