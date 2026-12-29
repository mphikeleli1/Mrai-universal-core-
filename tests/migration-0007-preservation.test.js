import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migrationNames = [
  "0001_core_foundation.sql",
  "0002_channel_ingress.sql",
  "0003_interpretation.sql",
  "0004_intake.sql",
  "0005_usage_metering.sql",
  "0006_interpretation_runner_diagnostics.sql"
];
const migrationDirectory = new URL("../migrations/", import.meta.url);
const now = "2026-12-29T10:00:00.000Z";

test("migration 0007 preserves valid existing handling rows, relationships, index and immutable triggers", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    for (const name of migrationNames) {
      db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
    }

    db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
      .run("preserve-owner","preserve-lookup","key-1",now,now);
    db.prepare("INSERT INTO core_tasks(task_id,created_at,updated_at,version,owner_user_id,lifecycle_status) VALUES(?,?,?,1,?,'RECEIVED')")
      .run("preserve-task",now,now,"preserve-owner");

    const kinds = ["recorded","clarification","informational","unsupported_capability","refuse","unsupported","waiting","model_clarification"];
    for (let index=0; index<kinds.length; index++) {
      const suffix = String(index+1);
      const conversation = "preserve-conversation";
      const inboundPayload = "preserve-inbound-payload-"+suffix;
      const resultPayload = "preserve-result-payload-"+suffix;
      const event = "preserve-event-"+suffix;
      const job = "preserve-job-"+suffix;
      const interpretation = "preserve-interpretation-"+suffix;
      db.prepare("INSERT OR IGNORE INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
        .run(conversation,"preserve-owner",now,now);
      for (const payload of [inboundPayload,resultPayload]) {
        db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,'test','key-1','AES-256-GCM','nonce','ciphertext','tag',?)")
          .run(payload,"preserve-owner",now);
      }
      db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')")
        .run(event,"provider-"+suffix,"preserve-owner",conversation,inboundPayload,1798192800,now);
      db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES(?,?,?,'DONE',?,?)")
        .run(job,event,"preserve-owner",now,now);
      db.prepare("INSERT INTO interpretations(interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at) VALUES(?,?,?, ?,1,'informational','high',?)")
        .run(interpretation,job,"preserve-owner",resultPayload,now);
      db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,?,?,?)")
        .run(interpretation,"preserve-owner",index===0?"preserve-task":null,kinds[index],now);
    }

    const before = db.prepare("SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at FROM interpretation_handling ORDER BY interpretation_id").all();
    assert.equal(before.length,8);
    assert.equal(before.find(row=>row.reply_kind==="recorded").task_id,"preserve-task");

    db.exec(await readFile(new URL("0007_interpretation_handling_reply_kinds.sql", migrationDirectory), "utf8"));

    const after = db.prepare("SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at FROM interpretation_handling ORDER BY interpretation_id").all();
    assert.deepEqual(after,before,"every existing handling row and nullable task relationship must be preserved byte-for-byte");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_interpretation_handling_owner_time'").get());
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_update'").get());
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_delete'").get());

    assert.throws(()=>db.prepare("UPDATE interpretation_handling SET reply_kind='refuse' WHERE interpretation_id=?").run(before[0].interpretation_id),/immutable/);
    assert.throws(()=>db.prepare("DELETE FROM interpretation_handling WHERE interpretation_id=?").run(before[0].interpretation_id),/immutable/);

    for (const replyKind of ["coming_soon","unconfigured"]) {
      const interpretationId = "preserve-interpretation-"+(replyKind==="coming_soon"?"9":"10");
      const suffix = replyKind==="coming_soon"?"9":"10";
      const conversation = "preserve-conversation";
      const inboundPayload = "preserve-inbound-payload-"+suffix;
      const resultPayload = "preserve-result-payload-"+suffix;
      const event = "preserve-event-"+suffix;
      const job = "preserve-job-"+suffix;
      db.prepare("INSERT OR IGNORE INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
        .run(conversation,"preserve-owner",now,now);
      for (const payload of [inboundPayload,resultPayload]) {
        db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,'test','key-1','AES-256-GCM','nonce','ciphertext','tag',?)")
          .run(payload,"preserve-owner",now);
      }
      db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')")
        .run(event,"provider-"+suffix,"preserve-owner",conversation,inboundPayload,1798192800,now);
      db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES(?,?,?,'DONE',?,?)")
        .run(job,event,"preserve-owner",now,now);
      db.prepare("INSERT INTO interpretations(interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at) VALUES(?,?,?, ?,1,'propose','high',?)")
        .run(interpretationId,job,"preserve-owner",resultPayload,now);
      db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,?,?)")
        .run(interpretationId,"preserve-owner",replyKind,now);
    }

    const suffix = "11";
    const conversation = "preserve-conversation";
    const inboundPayload = "preserve-inbound-payload-"+suffix;
    const resultPayload = "preserve-result-payload-"+suffix;
    const event = "preserve-event-"+suffix;
    const job = "preserve-job-"+suffix;
    db.prepare("INSERT OR IGNORE INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
      .run(conversation,"preserve-owner",now,now);
    for (const payload of [inboundPayload,resultPayload]) {
      db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,'test','key-1','AES-256-GCM','nonce','ciphertext','tag',?)")
        .run(payload,"preserve-owner",now);
    }
    db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')")
      .run(event,"provider-"+suffix,"preserve-owner",conversation,inboundPayload,1798192800,now);
    db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES(?,?,?,'DONE',?,?)")
      .run(job,event,"preserve-owner",now,now);
    db.prepare("INSERT INTO interpretations(interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at) VALUES(?,?,?, ?,1,'propose','high',?)")
      .run("preserve-interpretation-"+suffix,job,"preserve-owner",resultPayload,now);

    assert.throws(()=>db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,'not_a_reply_kind',?)")
      .run("preserve-interpretation-11","preserve-owner",now),/CHECK constraint failed/);
    assert.throws(()=>db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,'informational',?)")
      .run("preserve-interpretation-11","missing-owner",now),/FOREIGN KEY constraint failed/);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  } finally {
    db.close();
  }
});
