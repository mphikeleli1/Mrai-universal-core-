import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON");
const migrationDirectory = new URL("../migrations/", import.meta.url);
const migrationNames = (await readdir(migrationDirectory)).filter(name => name.endsWith(".sql")).sort();
for (const name of migrationNames) db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));

db.exec(`
  CREATE TABLE d1_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`);
const ledger = db.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)");
for (const name of migrationNames) ledger.run(name, "2026-01-01T00:00:00.000Z");

db.exec(`
  INSERT INTO identities (user_id,lookup_hash,lookup_key_id,status,created_at,updated_at)
  VALUES ('private-seed-user','private-seed-lookup','test-key','active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
  INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
  VALUES
    ('private-address-payload','private-seed-user','channel_address','test-key','AES-256-GCM','bm9uY2U=','PRIVATE_MESSAGE_BODY_SENTINEL','dGFn','2026-01-01T00:00:00.000Z'),
    ('private-reply-payload','private-seed-user','outbound_reply','test-key','AES-256-GCM','bm9uY2Uy','PRIVATE_REPLY_BODY_SENTINEL','dGFnMg==','2026-01-01T00:00:00.000Z'),
    ('private-result-payload','private-seed-user','interpretation_result','test-key','AES-256-GCM','bm9uY2Uz','PRIVATE_RESULT_BODY_SENTINEL','dGFnMw==','2026-01-01T00:00:00.000Z'),\n    ('private-phone-payload','private-seed-user','channel_address','test-key','AES-256-GCM','bm9uY2U0','MTU1NTEyMzQ1Njc=','dGFnNA==','2026-01-01T00:00:00.000Z');
  INSERT INTO conversations
    (conversation_id,owner_user_id,channel,status,created_at,updated_at)
  VALUES ('private-seed-conversation','private-seed-user','whatsapp','active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
  INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,owner_user_id,conversation_id,
     provider_timestamp,received_at,processing_status)
  VALUES ('private-seed-inbound-event','whatsapp','PRIVATE_PROVIDER_INBOUND_ID','incomingMessageReceived',
    'private-seed-user','private-seed-conversation',1767225600,'2026-01-01T00:00:00.000Z','RECEIVED_PENDING_INTERPRETATION');
  INSERT INTO interpretation_jobs
    (job_id,inbound_event_id,owner_user_id,status,attempt_count,generation,created_at,updated_at)
  VALUES ('private-seed-job','private-seed-inbound-event','private-seed-user','DONE',1,0,
    '2026-01-01T00:00:01.000Z','2026-01-01T00:00:02.000Z');
  INSERT INTO interpretations
    (interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at)
  VALUES ('private-seed-interpretation','private-seed-job','private-seed-user','private-result-payload',1,'informational','high',
    '2026-01-01T00:00:03.000Z');
  INSERT INTO outbound_messages
    (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,
     idempotency_key,attempt_count,provider_message_id,created_at,updated_at)
  VALUES ('private-seed-outbound','private-seed-conversation','private-seed-user','private-reply-payload','session','SENT_ACCEPTED',
    'intake:private-seed-interpretation:reply',1,'PRIVATE_PROVIDER_OUTBOUND_ID',
    '2026-01-01T00:00:04.000Z','2026-01-01T00:00:05.000Z');
  INSERT INTO outbound_attempts
    (attempt_id,outbound_message_id,attempt_number,fencing_token,outcome,provider_message_id,attempted_at)
  VALUES ('private-seed-outbound-attempt','private-seed-outbound',1,'private-seed-fence','accepted','PRIVATE_PROVIDER_OUTBOUND_ID',
    '2026-01-01T00:00:05.000Z');
  INSERT INTO delivery_evidence
    (evidence_id,channel,provider_message_id,provider_status,outbound_message_id,conversation_id,received_at,matched_at)
  VALUES ('private-seed-delivery-evidence','whatsapp','PRIVATE_PROVIDER_OUTBOUND_ID','delivered','private-seed-outbound',
    'private-seed-conversation','2026-01-01T00:00:06.000Z','2026-01-01T00:00:06.000Z');
`);

function jsonResponse(result, status = 200) {
  const body = status >= 400
    ? { success: false, errors: [{ code: 1000 }], result: null }
    : { success: true, errors: [], result };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

const fakeRequestCounts = { olderWithoutParams: 0, cohortWithFiveParams: 0 };
process.on("exit", () => {
  process.stderr.write("FAKE_REQUEST_ASSERTIONS older_params_absent=" + fakeRequestCounts.olderWithoutParams +
    " cohort_params_five=" + fakeRequestCounts.cohortWithFiveParams + "\\n");
});

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.endsWith("/health")) return new Response("ok", { status: 200 });
  if (!url.startsWith("https://api.cloudflare.com/client/v4")) {
    return jsonResponse(null, 404);
  }
  if (url.endsWith("/workers/subdomain")) {
    return jsonResponse({ subdomain: "fake-test-subdomain" });
  }
  if (url.endsWith("/workers/scripts/mrai-live-test/settings")) {
    return jsonResponse({
      workers_dev: true,
      bindings: [
        { type: "ai", name: "AI" },
        { type: "plain_text", name: "INTERPRETER_ENABLED", text: "on" },
        { type: "plain_text", name: "CORE_REPLIES", text: "on" },
        { type: "plain_text", name: "CHANNEL_TEST_ACK", text: "off" },
        { type: "plain_text", name: "OUTBOUND_ENABLED", text: "on" },
        { type: "plain_text", name: "AI_PRIMARY_MODEL", text: "test-model" },
        { type: "plain_text", name: "AI_FALLBACK_MODEL", text: "test-model" }
      ]
    });
  }
  if (url.endsWith("/d1/database")) {
    return jsonResponse([{ name: "mrai-live-test-db", uuid: "00000000-0000-4000-8000-000000000001" }]);
  }
  if (url.endsWith("/query")) {
    const request = JSON.parse(init.body || "{}");
    const sql = typeof request.sql === "string" ? request.sql.trim() : "";
    const params = Array.isArray(request.params) ? request.params : [];
    const isCohortQuery = /IN \\(\\?1,\\?2,\\?3,\\?4,\\?5\\)/.test(sql);
    if (isCohortQuery) {
      if (!Object.prototype.hasOwnProperty.call(request, "params") || params.length !== 5) {
        return jsonResponse(null, 400);
      }
      fakeRequestCounts.cohortWithFiveParams++;
    } else {
      if (Object.prototype.hasOwnProperty.call(request, "params")) return jsonResponse(null, 400);
      fakeRequestCounts.olderWithoutParams++;
    }
    if (!/^(SELECT|WITH)\b/i.test(sql)) return jsonResponse(null, 400);
    if (process.env.FAKE_FAIL_TIMING_QUERY === "1" && sql.includes("first_attempted_at")) {
      return jsonResponse(null, 503);
    }
    try {
      const results = db.prepare(sql).all(...params);
      return jsonResponse([{ results, success: true, meta: {} }]);
    } catch {
      return jsonResponse(null, 400);
    }
  }
  return jsonResponse(null, 404);
};
