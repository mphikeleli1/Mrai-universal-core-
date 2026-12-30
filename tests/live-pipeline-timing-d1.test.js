import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import {
  LIVE_PIPELINE_TIMING_JOBS_QUERY,
  LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
  LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
  LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY
} from "../scripts/live-pipeline-timing-report.js";
import { buildTimingCohortParams } from "../scripts/report-live-pipeline-state.js";

test("all timing report SELECTs prepare and execute against the migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const migrationDirectory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(migrationDirectory))
      .filter(name => name.endsWith(".sql"))
      .sort();
    assert.ok(names.length > 0);
    for (const name of names) {
      db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
    }
    for (const sql of [
      LIVE_PIPELINE_TIMING_JOBS_QUERY,
      LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
      LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
      LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY
    ]) {
      assert.doesNotThrow(() => db.prepare(sql).all());
    }
  } finally {
    db.close();
  }
});

test("one-job cohort executes both dependent SELECTs with five real D1 bindings", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const migrationDirectory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(migrationDirectory))
      .filter(name => name.endsWith(".sql"))
      .sort();
    for (const name of names) db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
    const params = buildTimingCohortParams([{job_id:"d1-bound-job"}]);
    assert.equal(params.length, 5);
    assert.deepEqual(params, ["d1-bound-job","__no_matching_job__","__no_matching_job__","__no_matching_job__","__no_matching_job__"]);
    // Seed a complete, isolated fixture through the migrated schema so both
    // dependent SELECTs must return rows for the selected job id.
    db.exec(`
      INSERT INTO identities (user_id,lookup_hash,lookup_key_id,status,created_at,updated_at)
      VALUES ('d1-user','d1-lookup-hash','test-key','active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
      INSERT INTO protected_payloads
        (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
      VALUES
        ('d1-address-payload','d1-user','channel_address','test-key','AES-256-GCM','bm9uY2U=','Y2lwaGVy','dGFn','2026-01-01T00:00:00.000Z'),
        ('d1-reply-payload','d1-user','outbound_reply','test-key','AES-256-GCM','bm9uY2Uy','Y2lwaGVyMg==','dGFnMg==','2026-01-01T00:00:00.000Z'),
        ('d1-result-payload','d1-user','interpretation_result','test-key','AES-256-GCM','bm9uY2Uz','Y2lwaGVyMw==','dGFnMw==','2026-01-01T00:00:00.000Z');
      INSERT INTO conversations
        (conversation_id,owner_user_id,channel,status,created_at,updated_at)
      VALUES ('d1-conversation','d1-user','whatsapp','active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
      INSERT INTO inbound_events
        (event_id,channel,provider_message_id,provider_event_type,owner_user_id,conversation_id,
         provider_timestamp,received_at,processing_status)
      VALUES ('d1-inbound-event','whatsapp','provider-inbound-fixture','incomingMessageReceived',
        'd1-user','d1-conversation',1767225600,'2026-01-01T00:00:00.000Z','RECEIVED_PENDING_INTERPRETATION');
      INSERT INTO interpretation_jobs
        (job_id,inbound_event_id,owner_user_id,status,attempt_count,generation,created_at,updated_at)
      VALUES ('d1-bound-job','d1-inbound-event','d1-user','DONE',1,0,
        '2026-01-01T00:00:01.000Z','2026-01-01T00:00:02.000Z');
      INSERT INTO interpretations
        (interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at)
      VALUES ('d1-interpretation','d1-bound-job','d1-user','d1-result-payload',1,'informational','high',
        '2026-01-01T00:00:03.000Z');
      INSERT INTO outbound_messages
        (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,
         idempotency_key,attempt_count,provider_message_id,created_at,updated_at)
      VALUES ('d1-outbound','d1-conversation','d1-user','d1-reply-payload','session','SENT_ACCEPTED',
        'intake:d1-interpretation:reply',1,'provider-outbound-fixture',
        '2026-01-01T00:00:04.000Z','2026-01-01T00:00:05.000Z');
      INSERT INTO outbound_attempts
        (attempt_id,outbound_message_id,attempt_number,fencing_token,outcome,provider_message_id,attempted_at)
      VALUES ('d1-outbound-attempt','d1-outbound',1,'d1-fence','accepted','provider-outbound-fixture',
        '2026-01-01T00:00:05.000Z');
      INSERT INTO delivery_evidence
        (evidence_id,channel,provider_message_id,provider_status,outbound_message_id,conversation_id,received_at,matched_at)
      VALUES ('d1-delivery-evidence','whatsapp','provider-outbound-fixture','delivered','d1-outbound',
        'd1-conversation','2026-01-01T00:00:06.000Z','2026-01-01T00:00:06.000Z');
    `);
    const outboundRows = db.prepare(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY).all(...params);
    assert.equal(outboundRows.length, 1);
    assert.deepEqual(outboundRows.map(row => ({
      job_id: row.job_id, attempt_number: Number(row.attempt_number), outcome: row.outcome
    })), [{job_id:"d1-bound-job",attempt_number:1,outcome:"accepted"}]);
    const deliveryRows = db.prepare(LIVE_PIPELINE_TIMING_DELIVERY_QUERY).all(...params);
    assert.equal(deliveryRows.length, 1);
    assert.deepEqual(deliveryRows.map(row => ({
      job_id: row.job_id, provider_status: row.provider_status,
      received_at: row.received_at, matched: Number(row.matched)
    })), [{job_id:"d1-bound-job",provider_status:"delivered",
      received_at:"2026-01-01T00:00:06.000Z",matched:1}]);

    const differentJobParams = ["different-job",...params.slice(1)];
    assert.deepEqual(db.prepare(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY).all(...differentJobParams), []);
    assert.deepEqual(db.prepare(LIVE_PIPELINE_TIMING_DELIVERY_QUERY).all(...differentJobParams), []);
  } finally {
    db.close();
  }
});
