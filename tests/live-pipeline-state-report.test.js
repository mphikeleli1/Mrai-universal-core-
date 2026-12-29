import test from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_FLAG_NAMES,
  LIVE_PIPELINE_D1_QUERIES,
  inspectAiConfiguration,
  resolveWorkersDevEnabled,
  safeD1FailureCategory,
  safeD1ProviderCode,
  LIVE_PIPELINE_RECENT_JOBS_QUERY,
  formatRecentJobRow,
  LIVE_SCHEMA_OBJECTS_QUERY,
  LIVE_MIGRATION_LEDGER_QUERY,
  LIVE_HANDLING_COUNTS_QUERY,
  LIVE_UNHANDLED_DONE_QUERY,
  LIVE_UNHANDLED_DONE_COUNT_QUERY,
  formatSchemaObjectRow,
  formatMigrationLedgerRow,
  formatHandlingCountRow,
  formatUnhandledDoneRow,
  LIVE_FIRST_ATTEMPTS_QUERY,
  LIVE_RECENT_ATTEMPTS_QUERY,
  formatAiReliabilityReport
} from "../scripts/report-live-pipeline-state.js";

test("live flag report excludes PUBLIC_ENDPOINT because workers_dev reports it", () => {
  assert.deepEqual(LIVE_FLAG_NAMES, [
    "INTERPRETER_ENABLED",
    "CORE_REPLIES",
    "CHANNEL_TEST_ACK",
    "OUTBOUND_ENABLED"
  ]);
});

test("workers.dev state prefers the Worker settings response", () => {
  assert.equal(resolveWorkersDevEnabled({ workers_dev: true }, { enabled: false }), true);
  assert.equal(resolveWorkersDevEnabled({ settings: { workers_dev: false } }, { enabled: true }), false);
});

test("workers.dev state falls back to the script subdomain enabled field", () => {
  assert.equal(resolveWorkersDevEnabled({}, { enabled: true }), true);
  assert.equal(resolveWorkersDevEnabled({ workers_dev: null }, { enabled: false }), false);
});

test("workers.dev state remains unknown when neither source provides a boolean", () => {
  assert.equal(resolveWorkersDevEnabled({}, {}), null);
  assert.equal(resolveWorkersDevEnabled(null, { enabled: "yes" }), null);
});


test("D1 report exposes only allowlisted failure categories", () => {
  assert.equal(safeD1FailureCategory({ code: "HTTP_403" }), "HTTP_403");
  assert.equal(safeD1FailureCategory({ code: "HTTP_500" }), "HTTP_500");
  assert.equal(safeD1FailureCategory({ code: "API_REJECTED" }), "API_REJECTED");
  assert.equal(safeD1FailureCategory({ code: "D1_RESPONSE_SHAPE" }), "D1_RESPONSE_SHAPE");
  assert.equal(safeD1FailureCategory({ code: "DATABASE_NOT_UNIQUE" }), "DATABASE_NOT_UNIQUE");
  assert.equal(safeD1FailureCategory({ code: "secret-or-provider-text" }), "NETWORK_OR_UNEXPECTED");
  assert.equal(safeD1FailureCategory(new Error("sensitive response body")), "NETWORK_OR_UNEXPECTED");
});



test("D1 provider diagnostics expose only bounded numeric codes", () => {
  assert.equal(safeD1ProviderCode({ providerCode: 7500 }), "7500");
  assert.equal(safeD1ProviderCode({ providerCode: "7500" }), null);
  assert.equal(safeD1ProviderCode({ providerCode: -1 }), null);
  assert.equal(safeD1ProviderCode({ providerCode: 10000000000 }), null);
  assert.equal(safeD1ProviderCode({ providerCode: "private provider text" }), null);
  assert.equal(safeD1ProviderCode(new Error("sensitive response body")), null);
});


test("live D1 diagnostics use separate read-only queries with stable safe labels", () => {
  assert.deepEqual(LIVE_PIPELINE_D1_QUERIES.map(query => query.name), [
    "active_routes",
    "inbound_events",
    "outbox",
    "interpretation_jobs",
    "interpretation_attempts",
    "usage_reservations",
    "runner_events_30d",
    "platform_cost_windows",
    "usage_periods",
    "usage_configuration_counts",
    "usage_cost_reconciliations",
    "usage_ledger"
  ]);
  for (const query of LIVE_PIPELINE_D1_QUERIES) {
    assert.equal(typeof query.sql, "string");
    assert.match(query.sql, /^SELECT /);
    assert.doesNotMatch(query.sql, /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
  }
});


test("AI configuration diagnostics expose presence and equality without model identifiers", () => {
  const configured = inspectAiConfiguration([
    { type: "ai", name: "AI" },
    { type: "plain_text", name: "AI_PRIMARY_MODEL", text: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    { type: "plain_text", name: "AI_FALLBACK_MODEL", text: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }
  ]);
  assert.deepEqual(configured, {
    aiBinding: true, primaryModel: true, fallbackModel: true, modelsMatch: true
  });
  const missing = inspectAiConfiguration([
    { type: "plain_text", name: "AI_PRIMARY_MODEL", text: "invalid model id with spaces" }
  ]);
  assert.deepEqual(missing, {
    aiBinding: false, primaryModel: false, fallbackModel: false, modelsMatch: false
  });
});


test("recent-job report is a bounded read-only join and selects no payload content", () => {
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/^\s*SELECT /i);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/interpretation_kind/);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/LIMIT 10\s*$/i);
  assert.doesNotMatch(LIVE_PIPELINE_RECENT_JOBS_QUERY,/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
  assert.doesNotMatch(LIVE_PIPELINE_RECENT_JOBS_QUERY,/payload|ciphertext|message_text|body_text/i);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/usage_reservations/);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/outbound_messages/);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/interpretation_attempts/);
});

test("recent-job report emits an opaque ID and status metadata only", () => {
  const privateJobId="internal-job-identifier", privatePayload="PRIVATE WHATSAPP MESSAGE BODY";
  const line=formatRecentJobRow({job_id:privateJobId,status:"DONE",interpretation_kind:"informational",attempt_count:3,reservation_status:"COMMITTED",
    outbox_status:"SENT_ACCEPTED",created_at:"2026-12-29T10:00:00.000Z",payload_text:privatePayload});
  assert.match(line,/^RECENT_JOB id=[a-f0-9]{16} job=DONE kind=informational attempts=3 reservation=COMMITTED outbox=SENT_ACCEPTED created_at=/);
  assert.equal(line.includes(privateJobId),false);
  assert.equal(line.includes(privatePayload),false);
  assert.throws(()=>formatRecentJobRow({job_id:"j",status:"UNKNOWN",interpretation_kind:"none",attempt_count:0,created_at:"2026-12-29T10:00:00Z"}),/Invalid recent job diagnostic row/);
  assert.throws(()=>formatRecentJobRow({job_id:"j",status:"DONE",interpretation_kind:"private",attempt_count:0,created_at:"2026-12-29T10:00:00Z"}),/Invalid recent job diagnostic row/);
});

test("new live diagnostics are SELECT-only and limited to schema, ledger and status metadata", () => {
  for (const sql of [LIVE_SCHEMA_OBJECTS_QUERY, LIVE_MIGRATION_LEDGER_QUERY,
    LIVE_HANDLING_COUNTS_QUERY, LIVE_UNHANDLED_DONE_COUNT_QUERY, LIVE_UNHANDLED_DONE_QUERY]) {
    assert.match(sql,/^\s*SELECT /i);
    assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    assert.doesNotMatch(sql,/payload|ciphertext|message_text|body_text/i);
  }
  assert.match(LIVE_SCHEMA_OBJECTS_QUERY,/sqlite_master/);
  assert.match(LIVE_MIGRATION_LEDGER_QUERY,/d1_migrations/);
  assert.match(LIVE_HANDLING_COUNTS_QUERY,/GROUP BY reply_kind/);
  assert.match(LIVE_UNHANDLED_DONE_QUERY,/j.status = 'DONE'/);
  assert.match(LIVE_UNHANDLED_DONE_COUNT_QUERY,/COUNT\(\*\)/);
  assert.match(LIVE_UNHANDLED_DONE_QUERY,/LIMIT 10/);
  assert.match(LIVE_UNHANDLED_DONE_QUERY,/task_id/);
});

test("schema and migration formatters allow only expected object names and safe ledger labels", () => {
  assert.match(formatSchemaObjectRow({type:"table",name:"interpretation_handling",sql:"CREATE TABLE interpretation_handling (...)"}),/^SCHEMA_OBJECT type=table name=interpretation_handling sql=/);
  assert.throws(()=>formatSchemaObjectRow({type:"table",name:"users",sql:"CREATE TABLE users(secret TEXT)"}),/Invalid schema diagnostic row/);
  assert.equal(formatMigrationLedgerRow({name:"0007_interpretation_handling_reply_kinds.sql",applied_at:"2026-12-29 18:00:00"}),"MIGRATION name=0007_interpretation_handling_reply_kinds.sql applied_at=2026-12-29 18:00:00");
  assert.throws(()=>formatMigrationLedgerRow({name:"private data",applied_at:"now"}),/Invalid migration ledger row/);
});

test("handling counts and unhandled rows expose counts and opaque identifiers only", () => {
  assert.equal(formatHandlingCountRow({reply_kind:"coming_soon",count:4}),"HANDLING_COUNT reply_kind=coming_soon count=4");
  assert.throws(()=>formatHandlingCountRow({reply_kind:"private value",count:1}),/Invalid handling count row/);
  const privateInterpretation="raw-interpretation-id";
  const privateJob="raw-job-id";
  const privateMessage="PRIVATE WHATSAPP BODY";
  const line=formatUnhandledDoneRow({interpretation_id:privateInterpretation,job_id:privateJob,status:"DONE",
    created_at:"2026-12-29T18:14:43.000Z",handling_status:"coming_soon",task_status:"NONE",outbox_status:"NONE",message_text:privateMessage});
  assert.match(line,/^UNHANDLED_DONE interpretation=[a-f0-9]{16} job_id=[a-f0-9]{16} job=DONE handling=coming_soon task=NONE outbox=NONE created_at=/);
  assert.equal(line.includes(privateInterpretation),false);
  assert.equal(line.includes(privateJob),false);
  assert.equal(line.includes(privateMessage),false);
  assert.throws(()=>formatUnhandledDoneRow({interpretation_id:"i",job_id:"j",status:"RUNNING",
    created_at:"2026-12-29T18:14:43.000Z",handling_status:"NONE",task_status:"NONE",outbox_status:"NONE"}),/Invalid unhandled interpretation diagnostic row/);
});

test("AI reliability queries are bounded SELECT-only reads over the newest 20 jobs", () => {
  for (const sql of [LIVE_FIRST_ATTEMPTS_QUERY, LIVE_RECENT_ATTEMPTS_QUERY]) {
    assert.match(sql,/^\s*WITH recent_jobs AS/i);
    assert.match(sql,/LIMIT 20/);
    assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    assert.doesNotMatch(sql,/payload|ciphertext|message_text|body_text/i);
  }
  assert.match(LIVE_FIRST_ATTEMPTS_QUERY,/attempt_number = 1/);
  assert.match(LIVE_RECENT_ATTEMPTS_QUERY,/LIMIT 80/);
});

test("AI reliability report covers valid, failed and all-valid/all-failed cohorts", () => {
  const base={job_id:"opaque-source-id",status:"DONE",created_at:"2026-12-29T10:00:00Z",
    attempt_count:1,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"prompt-v3",reason_code:null,attempted_at:"2026-12-29T10:00:01Z"};
  const allValid=Array.from({length:20},(_,i)=>({...base,job_id:"valid-job-"+i}));
  const valid=formatAiReliabilityReport(allValid.map(row=>({...row,outcome:"valid"})),
    allValid.map(row=>({...row,outcome:"valid"})));
  assert.ok(valid.includes("FIRST_ATTEMPT_VALID valid=20 jobs=20"));
  assert.ok(valid.includes("PROMPT_MODEL_SPLIT prompt_version=prompt-v3 model_id=@cf/model-a first_valid=20 jobs=20"));
  assert.ok(valid.includes("LIMITATION pre_0008_attempts_have_null_diagnostics"));
  const allFailed=Array.from({length:20},(_,i)=>({...base,job_id:"failed-job-"+i,status:"FAILED_FINAL",attempt_count:3}));
  const failed=formatAiReliabilityReport(allFailed.map(row=>({...row,outcome:"invalid"})),
    allFailed.flatMap(row=>[
      {...row,outcome:"invalid",attempt_number:1,reason_code:"SCHEMA_INVALID"},
      {...row,outcome:"timeout",attempt_number:2,reason_code:"PROVIDER_TIMEOUT"},
      {...row,outcome:"local",attempt_number:3,reason_code:"ATTEMPTS_EXHAUSTED"}
    ]));
  assert.ok(failed.includes("FIRST_ATTEMPT_VALID valid=0 jobs=20"));
  assert.ok(failed.includes("FIRST_ATTEMPT_OUTCOME outcome=invalid jobs=20"));
  assert.ok(failed.includes("ATTEMPTS_BUCKET bucket=3_PLUS jobs=20 failed_final=20"));
});

test("AI reliability report validates fields and never prints raw job IDs", () => {
  const row={job_id:"sensitive-raw-job-id",status:"DONE",created_at:"2026-12-29T10:00:00Z",
    attempt_count:1,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"v3",outcome:"invalid",reason_code:"SCHEMA_INVALID",attempted_at:"2026-12-29T10:00:01Z"};
  const lines=formatAiReliabilityReport([row],[row]);
  const output=lines.join("\n");
  assert.equal(output.includes(row.job_id),false);
  assert.match(output,/AI_ATTEMPT id=[a-f0-9]{16} attempt=1 model_role=primary outcome=invalid reason_code=SCHEMA_INVALID/);
  assert.throws(()=>formatAiReliabilityReport([{...row,outcome:"secret"}],[]),/Invalid AI first-attempt fields/);
  assert.throws(()=>formatAiReliabilityReport([row],[{...row,model_id:"private model text"}]),/Invalid AI per-attempt diagnostic row/);
  assert.throws(()=>formatAiReliabilityReport([row],[{...row,reason_code:"private text!"}]),/Invalid AI per-attempt diagnostic row/);
});

test("AI reliability report handles jobs with no first attempt without guessing", () => {
  const row={job_id:"job-no-attempt",status:"FAILED_FINAL",created_at:"2026-12-29T10:00:00Z",
    attempt_count:0,attempt_number:null,model_role:null,model_id:null,prompt_version:null,
    outcome:null,reason_code:null,attempted_at:null};
  const lines=formatAiReliabilityReport([row],[]);
  assert.ok(lines.includes("FIRST_ATTEMPT_OUTCOME outcome=no_attempt jobs=1"));
  assert.ok(lines.includes("ATTEMPTS_BUCKET bucket=0 jobs=1 failed_final=1"));
});


test("AI reliability report accepts a complete matching attempt snapshot", () => {
  const first={job_id:"snapshot-job",status:"DONE",created_at:"2026-12-29T10:00:00Z",
    attempt_count:2,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"prompt-v3",outcome:"invalid",reason_code:"SCHEMA_INVALID",attempted_at:"2026-12-29T10:00:01Z"};
  const attempts=[
    {...first},
    {...first,attempt_number:2,model_role:"primary_retry",outcome:"valid",reason_code:null,
      attempted_at:"2026-12-29T10:00:02Z"}
  ];
  assert.ok(formatAiReliabilityReport([first],attempts).some(line=>line.startsWith("LIMITATION ")));
});

test("AI reliability report fails closed when attempt rows are fewer than job attempt counts", () => {
  const first={job_id:"short-snapshot-job",status:"FAILED_FINAL",created_at:"2026-12-29T10:00:00Z",
    attempt_count:2,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"prompt-v3",outcome:"invalid",reason_code:"SCHEMA_INVALID",attempted_at:"2026-12-29T10:00:01Z"};
  assert.throws(()=>formatAiReliabilityReport([first],[first]),error=>error.code==="D1_ROW_INVALID");
});

test("AI reliability report fails closed when attempt rows exceed job attempt counts", () => {
  const first={job_id:"long-snapshot-job",status:"DONE",created_at:"2026-12-29T10:00:00Z",
    attempt_count:1,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"prompt-v3",outcome:"valid",reason_code:null,attempted_at:"2026-12-29T10:00:01Z"};
  const extra={...first,attempt_number:2,model_role:"primary_retry",outcome:"valid",
    attempted_at:"2026-12-29T10:00:02Z"};
  assert.throws(()=>formatAiReliabilityReport([first],[first,extra]),error=>error.code==="D1_ROW_INVALID");
});

test("AI reliability report fails closed when query snapshots contain different job cohorts", () => {
  const first={job_id:"cohort-a",status:"DONE",created_at:"2026-12-29T10:00:00Z",
    attempt_count:1,attempt_number:1,model_role:"primary",model_id:"@cf/model-a",
    prompt_version:"prompt-v3",outcome:"valid",reason_code:null,attempted_at:"2026-12-29T10:00:01Z"};
  const different={...first,job_id:"cohort-b"};
  assert.throws(()=>formatAiReliabilityReport([first],[different]),error=>error.code==="D1_ROW_INVALID");
});


test("AI reliability report splits first-attempt outcomes by model and prompt version", () => {
  const base = {
    status: "DONE",
    created_at: "2026-12-29T10:00:00Z",
    attempt_count: 1,
    attempt_number: 1,
    model_role: "primary",
    model_id: "@cf/zai-org/glm-4.7-flash",
    prompt_version: "v3",
    reason_code: null,
    attempted_at: "2026-12-29T10:00:01Z"
  };
  const rows = [
    { ...base, job_id: "glm-v3-valid", outcome: "valid" },
    { ...base, job_id: "glm-v3-invalid", outcome: "invalid" },
    { ...base, job_id: "glm-v3-timeout", outcome: "timeout" },
    { ...base, job_id: "glm-v1-timeout", prompt_version: "v1", outcome: "timeout" },
    { ...base, job_id: "other-model-invalid", model_id: "@cf/other-model", outcome: "invalid" }
  ];
  const lines = formatAiReliabilityReport(rows, rows);
  assert.ok(lines.includes("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=v1 model_id=@cf/zai-org/glm-4.7-flash outcome=timeout jobs=1"));
  assert.ok(lines.includes("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=v3 model_id=@cf/zai-org/glm-4.7-flash outcome=invalid jobs=1"));
  assert.ok(lines.includes("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=v3 model_id=@cf/zai-org/glm-4.7-flash outcome=timeout jobs=1"));
  assert.ok(lines.includes("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=v3 model_id=@cf/zai-org/glm-4.7-flash outcome=valid jobs=1"));
  assert.ok(lines.includes("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=v3 model_id=@cf/other-model outcome=invalid jobs=1"));
  assert.equal(lines.filter(line => line.startsWith("FIRST_ATTEMPT_MODEL_OUTCOME ")).length, 5);
});


test("GLM diagnostic report emits allowlisted invalid dimensions and duration buckets", () => {
  const base={job_id:"glm-job",status:"DONE",created_at:"2026-12-29T10:00:00Z",attempt_count:3,
    attempt_number:1,model_role:"primary",model_id:"@cf/zai-org/glm-4.7-flash",prompt_version:"v3",
    reason_code:"SCHEMA_INVALID",attempted_at:"2026-12-29T10:00:01Z"};
  const first=[{...base,outcome:"invalid"}];
  const attempts=[
    {...base,outcome:"invalid",invalid_class:"key_mismatch",invalid_detail:"V_KEYS",invalid_sub:null,duration_ms:4200},
    {...base,attempt_number:2,outcome:"timeout",reason_code:"PROVIDER_TIMEOUT",invalid_class:null,invalid_detail:null,invalid_sub:null,duration_ms:20000},
    {...base,attempt_number:3,outcome:"valid",reason_code:null,invalid_class:null,invalid_detail:null,invalid_sub:null,duration_ms:12000}
  ];
  const lines=formatAiReliabilityReport(first,attempts);
  assert.ok(lines.includes("GLM_INVALID_CLASS class=key_mismatch count=1"));
  assert.ok(lines.includes("GLM_INVALID_DETAIL detail=V_KEYS count=1"));
  assert.ok(lines.includes("GLM_DURATION bucket=under_5s count=1"));
  assert.ok(lines.includes("GLM_DURATION bucket=timeout count=1"));
  assert.ok(lines.includes("GLM_DURATION bucket=10_to_20s count=1"));
  assert.ok(lines.includes("LIMITATION pre_0008_attempts_have_null_diagnostics"));
});

test("GLM diagnostic report rejects unapproved diagnostic values and durations", () => {
  const row={job_id:"glm-job",status:"DONE",created_at:"2026-12-29T10:00:00Z",attempt_count:1,
    attempt_number:1,model_role:"primary",model_id:"@cf/zai-org/glm-4.7-flash",prompt_version:"v3",
    outcome:"invalid",reason_code:"SCHEMA_INVALID",attempted_at:"2026-12-29T10:00:01Z"};
  assert.throws(()=>formatAiReliabilityReport([row],[{...row,invalid_class:"private",duration_ms:10}]),/Invalid AI per-attempt diagnostic row/);
  assert.throws(()=>formatAiReliabilityReport([row],[{...row,invalid_class:null,duration_ms:600001}]),/Invalid AI per-attempt diagnostic row/);
});
