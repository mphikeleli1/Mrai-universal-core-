import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const T0 = "2027-01-01T10:00:00.000Z";
const T1 = "2027-01-01T10:01:00.000Z";

async function migratedDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) db.exec(await readFile(new URL("../migrations/" + name, import.meta.url), "utf8"));
  return db;
}

function seedActiveIntake(db,{intakeId,candidateId,ownerUserId,now}) {
  db.prepare(`INSERT INTO jobs_cv_intakes(
    intake_id,candidate_id,owner_user_id,status,started_at,last_activity_at,expires_at,ended_at,version
  ) VALUES(?,?,?,'ACTIVE',?,?,?,NULL,1)`).run(
    intakeId,candidateId,ownerUserId,now,now,
    new Date(Date.parse(now)+30*86400000).toISOString()
  );
  return intakeId;
}
function seedOwner(db, owner = "owner-1") {
  db.prepare(`INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at)
    VALUES(?,?,?,'active',?,?)`).run(owner, "hash-" + owner, "hmac-v1", T0, T0);
  db.prepare(`INSERT INTO inbound_events(
    event_id,channel,provider_message_id,provider_event_type,owner_user_id,
    provider_timestamp,received_at,processing_status
  ) VALUES(?,'whatsapp',?,'incomingMessageReceived',?,?,?,'IGNORED')`)
    .run("consent-request-event-" + owner, "provider-request-" + owner, owner, 1798797600, T0);
  db.prepare(`INSERT INTO inbound_events(
    event_id,channel,provider_message_id,provider_event_type,owner_user_id,
    provider_timestamp,received_at,processing_status
  ) VALUES(?,'whatsapp',?,'incomingMessageReceived',?,?,?,'IGNORED')`)
    .run("consent-reply-event-" + owner, "provider-reply-" + owner, owner, 1798797660, T1);
}

function acceptConsent(db, owner = "owner-1") {
  const requestId = "consent-" + owner;
  db.prepare(`INSERT INTO jobs_consent_requests(
    request_id,owner_user_id,purpose,notice_version,notice_sha256,
    request_inbound_event_id,status,created_at,expires_at
  ) VALUES(?,?,'CV_AND_JOB_SEARCH','jobs-notice-v1',?,?,'PENDING',?,?)`)
    .run(requestId, owner, "a".repeat(64), "consent-request-event-" + owner, T0, "2027-01-01T10:15:00.000Z");
  db.prepare(`UPDATE jobs_consent_requests
    SET reply_inbound_event_id=?,status='ACCEPTED',accepted_at=?,consumed_at=?
    WHERE request_id=?`)
    .run("consent-reply-event-" + owner, T1, T1, requestId);
  return requestId;
}

test("all migrations apply in order and Jobs consent requires a trusted distinct reply event", async () => {
  const db = await migratedDatabase();
  try {
    seedOwner(db);
    const requestId = acceptConsent(db);
    db.prepare(`INSERT INTO jobs_candidates(
      candidate_id,owner_user_id,status,created_at,updated_at,version,
      consent_id,consent_request_id,consent_purpose,consent_notice_version,
      consent_status,consent_accepted_at
    ) VALUES('candidate-1','owner-1','ACTIVE',?,?,1,'consent-id-1',?,
      'CV_AND_JOB_SEARCH','jobs-notice-v1','ACTIVE',?)`).run(T0, T0, requestId, T1);
    const intakeId=seedActiveIntake(db,{intakeId:"intake-1",candidateId:"candidate-1",ownerUserId:"owner-1",now:T0});
    const intakeId=seedActiveIntake(db,{intakeId:"intake-1",candidateId:"candidate-1",ownerUserId:"owner-1",now:T0});
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates").get().n, 1);
    assert.throws(() => db.prepare(`INSERT INTO jobs_consent_requests(
      request_id,owner_user_id,purpose,notice_version,notice_sha256,
      request_inbound_event_id,reply_inbound_event_id,status,created_at,expires_at,accepted_at,consumed_at
    ) VALUES('forged','owner-1','CV_AND_JOB_SEARCH','jobs-notice-v1',?,'consent-request-event-owner-1',
      'consent-reply-event-owner-1','ACCEPTED',?,?,?,?)`).run("b".repeat(64), T0, "2027-01-01T10:15:00.000Z", T1, T1),
    /must start pending/u);
  } finally {
    db.close();
  }
});

test("Jobs payloads require an active candidate owner and envelope-encrypted fields", async () => {
  const db = await migratedDatabase();
  try {
    seedOwner(db);
    const requestId = acceptConsent(db);
    db.prepare(`INSERT INTO jobs_candidates(
      candidate_id,owner_user_id,status,created_at,updated_at,version,
      consent_id,consent_request_id,consent_purpose,consent_notice_version,
      consent_status,consent_accepted_at
    ) VALUES('candidate-1','owner-1','ACTIVE',?,?,1,'consent-id-1',?,
      'CV_AND_JOB_SEARCH','jobs-notice-v1','ACTIVE',?)`).run(T0, T0, requestId, T1);
    const intakeId=seedActiveIntake(db,{intakeId:"intake-1",candidateId:"candidate-1",ownerUserId:"owner-1",now:T0});
    const insert = db.prepare(`INSERT INTO jobs_protected_payloads(
      payload_id,candidate_id,owner_user_id,purpose,key_id,algorithm,
      nonce_b64,ciphertext_b64,auth_tag_b64,wrapped_dek_nonce_b64,
      wrapped_dek_ciphertext_b64,wrapped_dek_auth_tag_b64,payload_schema_version,
      created_at,expires_at,intake_id
    ) VALUES(?,?,?,?,?,'AES-256-GCM-ENVELOPE-V1',?,?,?,?,?,?,1,?,?,?)`);
    insert.run("payload-1","candidate-1","owner-1","IN_PROGRESS_CV_ANSWERS","seal-v1",
      "nonce","cipher","tag","wrapped-nonce","wrapped-dek","wrapped-tag",T0,"2027-01-31T10:00:00.000Z",intakeId);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_protected_payloads WHERE erased_at IS NULL").get().n,1);
    assert.throws(() => insert.run("payload-bad","candidate-1","owner-other","IN_PROGRESS_CV_ANSWERS","seal-v1",
      "nonce","cipher","tag","wrapped-nonce","wrapped-dek","wrapped-tag",T0,"2027-01-31T10:00:00.000Z",intakeId));
    assert.throws(() => db.prepare(`INSERT INTO jobs_protected_payloads(
      payload_id,candidate_id,owner_user_id,purpose,key_id,algorithm,
      nonce_b64,ciphertext_b64,auth_tag_b64,wrapped_dek_nonce_b64,
      wrapped_dek_ciphertext_b64,wrapped_dek_auth_tag_b64,created_at,expires_at,intake_id
    ) VALUES('payload-no-dek','candidate-1','owner-1','IN_PROGRESS_CV_ANSWERS','seal-v1',
      'AES-256-GCM-ENVELOPE-V1','nonce','cipher','tag','','','',?,?,?)`).run(T0,"2027-01-31T10:00:00.000Z",intakeId));
  } finally {
    db.close();
  }
});

test("Jobs payload erasure requires a matching Core erasure grant and blanks wrapped DEK", async () => {
  const db = await migratedDatabase();
  try {
    seedOwner(db);
    const requestId = acceptConsent(db);
    db.prepare(`INSERT INTO jobs_candidates(
      candidate_id,owner_user_id,status,created_at,updated_at,version,
      consent_id,consent_request_id,consent_purpose,consent_notice_version,
      consent_status,consent_accepted_at
    ) VALUES('candidate-1','owner-1','ACTIVE',?,?,1,'consent-id-1',?,
      'CV_AND_JOB_SEARCH','jobs-notice-v1','ACTIVE',?)`).run(T0, T0, requestId, T1);
    const intakeId=seedActiveIntake(db,{intakeId:"intake-1",candidateId:"candidate-1",ownerUserId:"owner-1",now:T0});
    db.prepare(`INSERT INTO jobs_protected_payloads(
      payload_id,candidate_id,owner_user_id,purpose,key_id,algorithm,
      nonce_b64,ciphertext_b64,auth_tag_b64,wrapped_dek_nonce_b64,
      wrapped_dek_ciphertext_b64,wrapped_dek_auth_tag_b64,created_at,expires_at,intake_id
    ) VALUES('payload-1','candidate-1','owner-1','IN_PROGRESS_CV_ANSWERS','seal-v1',
      'AES-256-GCM-ENVELOPE-V1','nonce','cipher','tag','wrapped-nonce','wrapped-dek','wrapped-tag',?,?,?)`)
      .run(T0,"2027-01-31T10:00:00.000Z",intakeId);
    db.prepare("INSERT INTO erasure_requests(request_id,subject_user_id,scope,requested_at) VALUES('erase-1','owner-1','all_content',?)").run(T1);
    assert.throws(() => db.prepare(`UPDATE jobs_protected_payloads SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',
      wrapped_dek_nonce_b64='',wrapped_dek_ciphertext_b64='',wrapped_dek_auth_tag_b64='',erased_at=?
      WHERE payload_id='payload-1'`).run(T1), /recorded erasure/u);
    db.prepare("INSERT INTO jobs_payload_erasure_grants(payload_id,request_id,granted_at) VALUES('payload-1','erase-1',?)").run(T1);
    db.prepare(`UPDATE jobs_protected_payloads SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',
      wrapped_dek_nonce_b64='',wrapped_dek_ciphertext_b64='',wrapped_dek_auth_tag_b64='',erased_at=?
      WHERE payload_id='payload-1'`).run(T1);
    const erased = db.prepare("SELECT * FROM jobs_protected_payloads WHERE payload_id='payload-1'").get();
    assert.equal(erased.ciphertext_b64,"");
    assert.equal(erased.wrapped_dek_ciphertext_b64,"");
    assert.equal(erased.erased_at,T1);
  } finally {
    db.close();
  }
});
