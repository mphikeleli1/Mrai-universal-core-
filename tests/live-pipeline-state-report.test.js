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
  formatUnhandledDoneRow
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
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/LIMIT 10\s*$/i);
  assert.doesNotMatch(LIVE_PIPELINE_RECENT_JOBS_QUERY,/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
  assert.doesNotMatch(LIVE_PIPELINE_RECENT_JOBS_QUERY,/payload|ciphertext|message_text|body_text/i);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/usage_reservations/);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/outbound_messages/);
  assert.match(LIVE_PIPELINE_RECENT_JOBS_QUERY,/interpretation_attempts/);
});

test("recent-job report emits an opaque ID and status metadata only", () => {
  const privateJobId="internal-job-identifier", privatePayload="PRIVATE WHATSAPP MESSAGE BODY";
  const line=formatRecentJobRow({job_id:privateJobId,status:"DONE",attempt_count:3,reservation_status:"COMMITTED",
    outbox_status:"SENT_ACCEPTED",created_at:"2026-12-29T10:00:00.000Z",payload_text:privatePayload});
  assert.match(line,/^RECENT_JOB id=[a-f0-9]{16} job=DONE attempts=3 reservation=COMMITTED outbox=SENT_ACCEPTED created_at=/);
  assert.equal(line.includes(privateJobId),false);
  assert.equal(line.includes(privatePayload),false);
  assert.throws(()=>formatRecentJobRow({job_id:"j",status:"UNKNOWN",attempt_count:0,created_at:"2026-12-29T10:00:00Z"}),/Invalid recent job diagnostic row/);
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
  assert.match(LIVE_UNHANDLED_DONE_QUERY,/h\\.task_id/);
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
