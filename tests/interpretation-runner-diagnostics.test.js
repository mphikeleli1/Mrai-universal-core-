import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_PIPELINE_D1_QUERIES, LIVE_PIPELINE_RECENT_JOBS_QUERY } from "../scripts/report-live-pipeline-state.js";
import { createD1InterpretationJobRepository } from "../src/infrastructure/interpretation/job-repository.js";
import { completionTokensBucket, createInterpretationRunner } from "../src/infrastructure/interpretation/runner.js";

test("live pipeline diagnostic SQL runs against the complete migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));
  db.prepare("INSERT INTO interpretation_runner_daily (day_utc,event_code,event_count,updated_at) VALUES(date('now'),'RUN_INVOKED',1,datetime('now'))").run();
  const rows = LIVE_PIPELINE_D1_QUERIES.flatMap(query => db.prepare(query.sql).all());
  assert.deepEqual(db.prepare(LIVE_PIPELINE_RECENT_JOBS_QUERY).all(), []);
  assert.ok(rows.some(row => row.metric === "active_routes"));
  assert.ok(rows.some(row => row.metric === "runner_events_30d"));
  db.close();
});

test("runner diagnostics persist only allowlisted daily aggregate counters", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(await readFile(new URL("../migrations/0006_interpretation_runner_diagnostics.sql", import.meta.url), "utf8"));
  const adapter = {
    prepare(sql) {
      return { bind(...values) { return { run() { return db.prepare(sql).run(...values); } }; } };
    }
  };
  const repository = createD1InterpretationJobRepository(adapter, {
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "unused" }
  });
  await repository.recordRunnerEvent("RUN_INVOKED", "2026-12-28T10:00:00.000Z");
  await repository.recordRunnerEvent("GATE_DENIED", "2026-12-28T10:01:00.000Z");
  await repository.recordRunnerEvent("GATE_DENIED", "2026-12-28T10:02:00.000Z");
  const rows = db.prepare("SELECT day_utc,event_code,event_count FROM interpretation_runner_daily ORDER BY event_code").all();
  assert.deepEqual(rows.map(row => [row.day_utc,row.event_code,row.event_count]), [
    ["2026-12-28","GATE_DENIED",2],
    ["2026-12-28","RUN_INVOKED",1]
  ]);
  assert.deepEqual(db.prepare("PRAGMA table_info(interpretation_runner_daily)").all().map(row => row.name),
    ["day_utc","event_code","event_count","updated_at"]);
  await assert.rejects(repository.recordRunnerEvent("USER_PHONE", "2026-12-28T10:00:00.000Z"), /Invalid interpretation runner diagnostic event/);
  db.close();
});

test("runner records a selected job and UsageGate denial without identifiers", async () => {
  const events = [];
  const jobRepository = {
    async findNextPending() { return { job_id: "internal-job", owner_user_id: "internal-user", generation: 0 }; },
    async claim() { throw new Error("claim must not run after a denied gate"); },
    async loadInbound() { throw new Error("not reached"); },
    async complete() { throw new Error("not reached"); },
    async failFinal() { throw new Error("not reached"); },
    async recordRunnerEvent(code) { events.push(code); }
  };
  const runner = createInterpretationRunner({
    jobRepository,
    payloadSealer: { open: async () => "", seal: async () => ({}) },
    activeSealKeyId: "test-key",
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "test-id" },
    enabled: "on",
    usageGate: null
  });
  assert.deepEqual(await runner.runOne(), { status: "deferred", reason: "USAGE_GATE_UNAVAILABLE" });
  assert.deepEqual(events, ["RUN_INVOKED", "JOB_SELECTED", "GATE_DENIED"]);
});

test("a stalled diagnostic write cannot hold the interpretation runner indefinitely", async () => {
  const jobRepository = {
    async findNextPending() { throw new Error("disabled runner must not inspect jobs"); },
    async claim() { throw new Error("not reached"); },
    async loadInbound() { throw new Error("not reached"); },
    async complete() { throw new Error("not reached"); },
    async failFinal() { throw new Error("not reached"); },
    recordRunnerEvent() { return new Promise(() => {}); }
  };
  const runner = createInterpretationRunner({
    jobRepository,
    payloadSealer: { open: async () => "", seal: async () => ({}) },
    activeSealKeyId: "test-key",
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "test-id" },
    enabled: "off",
    usageGate: null
  });
  const started = Date.now();
  assert.deepEqual(await runner.runOne(), { status: "disabled", reason: "DISABLED" });
  assert.ok(Date.now() - started < 150, "diagnostic writes must have bounded latency");
});


test("completion token diagnostics use only the approved coarse buckets", () => {
  assert.deepEqual(
    [null, -1, 0, 1, 400, 401, 1999, 2000, 5000].map(completionTokensBucket),
    ["unknown", "unknown", "0", "1-400", "1-400", "401-1999", "401-1999", "2000+", "2000+"]
  );
});


function diagnosticRunnerFixture({ responses, attempts = [] }) {
  let nextId=0;
  const reservation={allowed:true,status:"HELD",reservationId:"diagnostic-reservation"};
  const usageGate={
    async reserve(){return reservation;},
    prepareCommit(){return [];},
    prepareRelease(){return [];},
    reservationGuard(){return {sql:"SELECT 1 FROM usage_reservations WHERE status='HELD' AND reservation_id=?",params:[reservation.reservationId]};}
  };
  const jobRepository={
    async findNextPending(){return {job_id:"diagnostic-job",generation:1,owner_user_id:"diagnostic-owner"};},
    async claim(){return {job_id:"diagnostic-job",owner_user_id:"diagnostic-owner",attempt_count:0,fencing_token:"diagnostic-fence"};},
    async loadInbound(){return {payload_id:"diagnostic-payload",payload_owner:"diagnostic-owner",purpose:"whatsapp-inbound",key_id:"key",algorithm:"AES-GCM",nonce_b64:"n",ciphertext_b64:"c",auth_tag_b64:"t"};},
    async appendAttempt(attempt){attempts.push(attempt);},
    async complete(){return {status:"done"};},
    async failFinal({reason}){return {status:"failed",reason};},
    async recordRunnerEvent(){}
  };
  const valid=JSON.stringify({v:1,kind:"unsupported",language:"en",summary:"Safe result",capability_id:null,clarification:null,confidence:"high",flags:[]});
  const runner=createInterpretationRunner({
    jobRepository,
    interpreterPort:{modelId:"diagnostic-model",async interpret(){
      const response=responses.shift();
      if(response instanceof Error) throw response;
      return response ?? {outcome:"ok",raw:valid,modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000};
    }},
    usageGate,
    payloadSealer:{
      async open(){return JSON.stringify({type:"text",text:"PRIVATE_PROMPT_SENTINEL"});},
      async seal(){return {payloadId:"result",ownerUserId:"diagnostic-owner",keyId:"key",algorithm:"AES-GCM",nonceB64:"n",ciphertextB64:"c",authTagB64:"t"};}
    },
    activeSealKeyId:"key",
    clock:{now(){return "2026-12-29T00:00:00.000Z";}},
    idGenerator:{next(){return "id-"+(++nextId);}},
    enabled:"on",appEnv:"test",enforcement:"enforce"
  });
  return runner;
}

test("invalid output diagnostics expose only allowlisted reasons and structural fence subcodes", async () => {
  const responses=[
    {outcome:"ok",raw:"```json\nPRIVATE_MODEL_OUTPUT_SENTINEL\n```",modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000},
    {outcome:"ok",raw:JSON.stringify({v:1,kind:"propose",language:"en",summary:"x",capability_id:"not-a-real-capability",clarification:null,confidence:"high",flags:[]}),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000},
    {outcome:"ok",raw:JSON.stringify({v:1,kind:"unsupported",language:"en",summary:"Safe result",capability_id:null,clarification:null,confidence:"high",flags:[]}),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000}
  ];
  const lines=[];
  const originalWarn=console.warn, originalInfo=console.info;
  try {
    console.warn=line=>lines.push(String(line));
    console.info=line=>lines.push(String(line));
    const result=await diagnosticRunnerFixture({responses}).runOne();
    assert.equal(result.status,"done");
  } finally { console.warn=originalWarn; console.info=originalInfo; }
  const invalid=lines.filter(line=>line.startsWith("AI_OUTPUT_INVALID"));
  assert.equal(invalid.length,2);
  assert.match(invalid[0],/^AI_OUTPUT_INVALID class=fenced reason=SCHEMA_INVALID sub=non_json_inside finish=stop requested_max=2000 completion_tokens=unknown len_bucket=\d+-\d+\+?$/);
  assert.match(invalid[1],/^AI_OUTPUT_INVALID class=enum_invalid reason=UNKNOWN_CAPABILITY finish=stop requested_max=2000 completion_tokens=unknown len_bucket=\d+-\d+\+?$/);
  const allowed=/^AI_OUTPUT_INVALID class=(empty|finish_length|fenced|not_json|key_mismatch|enum_invalid|length_exceeded|other) reason=(SCHEMA_INVALID|UNKNOWN_CAPABILITY|PROPOSE_WITHOUT_CAPABILITY|CAPABILITY_NOT_ALLOWED|CLARIFY_WITHOUT_QUESTION)(?: detail=(V_OBJECT|V_KEYS|V_VERSION|V_KIND|V_LANGUAGE|V_SUMMARY|V_CAPABILITY_TYPE|V_CLARIFICATION|V_CONFIDENCE|V_FLAGS))?(?: sub=(unclosed|text_outside|multiple_fences|non_json_inside|empty_inside|empty|no_brace|parse_error|text_before_json|text_after_json|multiple_objects|not_object|reasoning_only|other_unknown))? finish=(stop|length|other) requested_max=(2000|other) completion_tokens=(unknown|0|1-400|401-1999|2000\+) len_bucket=(0|1-100|101-400|401\+)$/;
  assert.ok(invalid.every(line=>allowed.test(line)),"every emitted field must be allowlisted");
  assert.doesNotMatch(lines.join("\n"),/PRIVATE_PROMPT_SENTINEL|PRIVATE_MODEL_OUTPUT_SENTINEL/);
});

test("runner-level timeout and transport failures log only fixed role and reason", async () => {
  const cases=[
    [new Error("PRIVATE_TRANSPORT_ERROR_SENTINEL"),"TRANSPORT"],
    [{outcome:"error",reason:"TIMEOUT"},"TIMEOUT"]
  ];
  for(const [response,expected] of cases){
    const responses=[response];
    const lines=[];
    const originalWarn=console.warn, originalInfo=console.info;
    try {
      console.warn=line=>lines.push(String(line));
      console.info=line=>lines.push(String(line));
      const result=await diagnosticRunnerFixture({responses}).runOne();
      assert.equal(result.status,"done");
    } finally { console.warn=originalWarn; console.info=originalInfo; }
    assert.ok(lines.includes("AI_ATTEMPT_FAILED role=primary reason="+expected));
    assert.doesNotMatch(lines.join("\n"),/PRIVATE_PROMPT_SENTINEL|PRIVATE_TRANSPORT_ERROR_SENTINEL/);
  }
});


test("fenced-output structural subcodes are limited to the five approved values", async () => {
  const cases=[
    ["unclosed", "```json\nnot-json"],
    ["text_outside", "intro\n```json\nnot-json\n```\noutro"],
    ["multiple_fences", "```json\nx\n```\n```json\ny\n```"],
    ["non_json_inside", "```json\nnot-json\n```"],
    ["empty_inside", "```json\n\n```"]
  ];
  for(const [expected,raw] of cases){
    const lines=[];
    const originalWarn=console.warn, originalInfo=console.info;
    try {
      console.warn=line=>lines.push(String(line));
      console.info=line=>lines.push(String(line));
      const result=await diagnosticRunnerFixture({responses:[
        {outcome:"ok",raw,modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000}
      ]}).runOne();
      assert.equal(result.status,"done");
    } finally { console.warn=originalWarn; console.info=originalInfo; }
    const line=lines.find(value=>value.startsWith("AI_OUTPUT_INVALID"));
    assert.ok(line, "invalid fenced output must be diagnosed");
    assert.ok(line.includes("class=fenced reason=SCHEMA_INVALID sub="+expected), line);
    assert.match(line,/^AI_OUTPUT_INVALID class=fenced reason=SCHEMA_INVALID sub=(unclosed|text_outside|multiple_fences|non_json_inside|empty_inside) /);
  }
});


// Regression coverage for each allowlisted schema-detail code.
test("schema validation diagnostics identify each fixed validation check without exposing content", async () => {
  const valid = {v:1,kind:"unsupported",language:"en",summary:"Safe result",capability_id:null,clarification:null,confidence:"high",flags:[]};
  const cases = [
    ["V_OBJECT", "[]"],
    ["V_KEYS", JSON.stringify({...valid, extra:"PRIVATE_FIELD"})],
    ["V_VERSION", JSON.stringify({...valid, v:2})],
    ["V_KIND", JSON.stringify({...valid, kind:"not-a-kind"})],
    ["V_LANGUAGE", JSON.stringify({...valid, language:"x".repeat(13)})],
    ["V_SUMMARY", JSON.stringify({...valid, summary:"x".repeat(301)})],
    ["V_CAPABILITY_TYPE", JSON.stringify({...valid, capability_id:"bad id"})],
    ["V_CLARIFICATION", JSON.stringify({...valid, clarification:"not allowed"})],
    ["V_CONFIDENCE", JSON.stringify({...valid, confidence:"not-a-confidence"})],
    ["V_FLAGS", JSON.stringify({...valid, flags:["emergency","emergency"]})]
  ];
  for (const [detail, raw] of cases) {
    const lines=[];
    const originalWarn=console.warn, originalInfo=console.info;
    try {
      console.warn=line=>lines.push(String(line));
      console.info=line=>lines.push(String(line));
      const result=await diagnosticRunnerFixture({responses:[
        {outcome:"ok",raw,modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000},
        {outcome:"ok",raw:JSON.stringify(valid),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000}
      ]}).runOne();
      assert.equal(result.status,"done");
    } finally { console.warn=originalWarn; console.info=originalInfo; }
    const line=lines.find(value=>value.startsWith("AI_OUTPUT_INVALID"));
    assert.ok(line, "invalid schema output must be diagnosed for "+detail);
    assert.ok(line.includes(" reason=") && line.includes(" detail="+detail+" "), line);
    assert.doesNotMatch(lines.join("\\n"),/PRIVATE_FIELD|Safe result/);
    assert.match(line,/^AI_OUTPUT_INVALID class=(key_mismatch|enum_invalid|length_exceeded|other) reason=(SCHEMA_INVALID|CLARIFY_WITHOUT_QUESTION) detail=(V_OBJECT|V_KEYS|V_VERSION|V_KIND|V_LANGUAGE|V_SUMMARY|V_CAPABILITY_TYPE|V_CLARIFICATION|V_CONFIDENCE|V_FLAGS) /);
  }
});

test("clean JSON, fenced prose and unclosed fences retain bounded structural diagnostics", async () => {
  const valid={v:1,kind:"unsupported",language:"en",summary:"Safe result",capability_id:null,clarification:null,confidence:"high",flags:[]};
  const tick=String.fromCharCode(96).repeat(3);
  const cases=[
    ["clean JSON", JSON.stringify({...valid,v:2}), "detail=V_VERSION"],
    ["fenced prose", "intro\n"+tick+"json\nnot-json\n"+tick+"\noutro", "sub=text_outside"],
    ["unclosed fence", tick+"json\nnot-json", "sub=unclosed"]
  ];
  for (const [name,raw,expected] of cases) {
    const lines=[];
    const originalWarn=console.warn, originalInfo=console.info;
    try {
      console.warn=line=>lines.push(String(line));
      console.info=line=>lines.push(String(line));
      await diagnosticRunnerFixture({responses:[
        {outcome:"ok",raw,modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000},
        {outcome:"ok",raw:JSON.stringify(valid),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000}
      ]}).runOne();
    } finally { console.warn=originalWarn; console.info=originalInfo; }
    const line=lines.find(value=>value.startsWith("AI_OUTPUT_INVALID"));
    assert.ok(line, name+" must be diagnosed");
    assert.ok(line.includes(expected), line);
    assert.doesNotMatch(lines.join("\n"),/PRIVATE_PROMPT_SENTINEL|PRIVATE_MODEL_OUTPUT_SENTINEL/);
  }
});






test("runner persists allowlisted invalid diagnostics and duration, while valid attempts store only duration", async () => {
  const attempts=[];
  const valid={v:1,kind:"unsupported",language:"en",summary:"Safe result",capability_id:null,clarification:null,confidence:"high",flags:[]};
  const lines=[];
  const originalWarn=console.warn, originalInfo=console.info;
  try {
    console.warn=line=>lines.push(String(line)); console.info=line=>lines.push(String(line));
    const runner=diagnosticRunnerFixture({attempts,responses:[
      {outcome:"ok",raw:JSON.stringify({...valid,v:2}),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000},
      {outcome:"ok",raw:JSON.stringify(valid),modelId:"diagnostic-model",finishReason:"stop",requestedMaxOutputTokens:2000}
    ]});
    assert.equal((await runner.runOne()).status,"done");
  } finally { console.warn=originalWarn; console.info=originalInfo; }
  assert.equal(attempts.length,2);
  assert.equal(attempts[0].invalidClass,"other");
  assert.equal(attempts[0].invalidDetail,"V_VERSION");
  assert.equal(attempts[0].invalidSub,"other_unknown");
  assert.ok(Number.isSafeInteger(attempts[0].durationMs) && attempts[0].durationMs>=0 && attempts[0].durationMs<=600000);
  assert.equal(attempts[1].invalidClass,null);
  assert.equal(attempts[1].invalidDetail,null);
  assert.equal(attempts[1].invalidSub,null);
  assert.ok(Number.isSafeInteger(attempts[1].durationMs) && attempts[1].durationMs>=0 && attempts[1].durationMs<=600000);
  assert.ok(lines.some(line=>line.startsWith("AI_OUTPUT_INVALID class=other reason=SCHEMA_INVALID detail=V_VERSION")));
  assert.doesNotMatch(lines.join("\n"),/Safe result/);
});
