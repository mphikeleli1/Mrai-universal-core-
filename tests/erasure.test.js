import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createD1ErasureRepository } from "../src/infrastructure/d1/erasure-repository.js";
import { createAesGcmSealer } from "../src/infrastructure/crypto/aes-gcm-sealer.js";

const AT = "2026-12-26T08:00:00.000Z";
const NOW = "2027-01-01T07:00:00.000Z";
const BLANK = "UPDATE protected_payloads SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',erased_at=? WHERE payload_id=?";

function d1Adapter(database) {
  return {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        run() { const result = database.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; }
      };
    },
    batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

async function setup() {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_core_foundation.sql", "0002_channel_ingress.sql", "0009_user_profile.sql", "0010_erasure.sql", "0012_jobs_candidate_foundation.sql", "0013_jobs_inbound_route_binding.sql", "0014_jobs_cv_intake_and_retention.sql"]) {
    db.exec(await readFile(new URL("../migrations/" + name, import.meta.url), "utf8"));
  }
  for (const user of ["u1", "u2"]) {
    db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run(user, "lookup-" + user, "key-1", "active", AT, AT);
    for (const [suffix, purpose] of [["a", "whatsapp-inbound"], ["b", "whatsapp-outbound"], ["r", "whatsapp-route-address"]]) {
      db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(user + suffix, user, purpose, "seal-1", "AES-256-GCM", "nonce", "SECRET-" + user + suffix, "tag", AT);
    }
    db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
      .run("c-" + user, user, AT, AT);
    db.prepare("INSERT INTO channel_routes(route_id,owner_user_id,channel,address_payload_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,'whatsapp',?,?,?,'active',?,?)")
      .run("route-" + user, user, user + "r", "lookup-" + user, "key-1", AT, AT);
    db.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,'session','PENDING',?,?,?)")
      .run("pending-" + user, "c-" + user, user, user + "b", "key-pending-" + user, AT, AT);
    db.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,'session','SENT_ACCEPTED',?,?,?)")
      .run("sent-" + user, "c-" + user, user, user + "a", "key-sent-" + user, AT, AT);
    db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',?,?,?,1,?,'RECEIVED_PENDING_INTERPRETATION')")
      .run("event-" + user, "provider-" + user, user, "c-" + user, user + "a", AT);
    db.prepare("INSERT INTO core_tasks(task_id,lifecycle_status,created_at,updated_at,version,owner_user_id,plan_hash) VALUES(?,'AWAITING_APPROVAL',?,?,1,?,'plan-1')")
      .run("task-" + user, AT, AT, user);
    db.prepare("INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,'plan-1',?,'hash','pending',?,?)")
      .run("approval-" + user, "task-" + user, user, "nonce-" + user, AT, AT);
    db.prepare("INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at) VALUES(?,?,1,0,?,?)")
      .run(user, "Name-" + user, AT, AT);
  }
  return { db, repo: createD1ErasureRepository(d1Adapter(db)) };
}

const one = (db, sql, ...args) => db.prepare(sql).get(...args);
const all = (db, sql, ...args) => db.prepare(sql).all(...args);

test("the database refuses ordinary changes and deletes of sealed payloads", async () => {
  const { db } = await setup();
  try {
    assert.throws(() => db.prepare("UPDATE protected_payloads SET ciphertext_b64='x' WHERE payload_id='u1a'").run(), /recorded erasure request/);
    assert.throws(() => db.prepare(BLANK).run(NOW, "u1a"), /recorded erasure request/);
    assert.throws(() => db.prepare("DELETE FROM protected_payloads WHERE payload_id='u1a'").run(), /protected payloads are immutable/);
  } finally { db.close(); }
});

test("a grant is only valid for the person who asked", async () => {
  const { db } = await setup();
  try {
    db.prepare("INSERT INTO erasure_requests(request_id,subject_user_id,scope,requested_at) VALUES('r1','u1','all_content',?)").run(NOW);
    assert.throws(() => db.prepare("INSERT INTO erasure_grants(payload_id,request_id,granted_at) VALUES('u2a','r1',?)").run(NOW), /must match the requesting person/);
  } finally { db.close(); }
});

test("even with a grant, only the content can be blanked, and only once", async () => {
  const { db } = await setup();
  try {
    db.prepare("INSERT INTO erasure_requests(request_id,subject_user_id,scope,requested_at) VALUES('r1','u1','all_content',?)").run(NOW);
    db.prepare("INSERT INTO erasure_grants(payload_id,request_id,granted_at) VALUES('u1a','r1',?)").run(NOW);
    assert.throws(() => db.prepare("UPDATE protected_payloads SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',erased_at=?,purpose='other' WHERE payload_id='u1a'").run(NOW), /recorded erasure request/);
    assert.throws(() => db.prepare("UPDATE protected_payloads SET ciphertext_b64='new',erased_at=? WHERE payload_id='u1a'").run(NOW), /recorded erasure request/);
    db.prepare(BLANK).run(NOW, "u1a");
    assert.throws(() => db.prepare(BLANK).run("2027-01-01T08:00:00.000Z", "u1a"), /recorded erasure request/);
  } finally { db.close(); }
});

test("erasing a person blanks their content and closes their account, and touches nobody else", async () => {
  const { db, repo } = await setup();
  try {
    const result = await repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW });
    assert.deepEqual({ ...result }, { status: "erased", requestId: "req-1", payloadsErased: 3 });

    for (const row of all(db, "SELECT * FROM protected_payloads WHERE owner_user_id='u1'")) {
      assert.equal(row.ciphertext_b64, ""); assert.equal(row.nonce_b64, ""); assert.equal(row.auth_tag_b64, "");
      assert.equal(row.erased_at, NOW);
    }
    for (const row of all(db, "SELECT * FROM protected_payloads WHERE owner_user_id='u2'")) {
      assert.match(row.ciphertext_b64, /^SECRET-/); assert.equal(row.erased_at, null);
    }
    assert.equal(one(db, "SELECT status FROM identities WHERE user_id='u1'").status, "closed");
    assert.equal(one(db, "SELECT lookup_hash FROM identities WHERE user_id='u1'").lookup_hash, "erased:u1");
    assert.equal(one(db, "SELECT status FROM identities WHERE user_id='u2'").status, "active");
    assert.equal(one(db, "SELECT status FROM channel_routes WHERE owner_user_id='u1'").status, "revoked");
    assert.equal(one(db, "SELECT lookup_hash FROM channel_routes WHERE owner_user_id='u1'").lookup_hash, "erased:route-u1");
    assert.equal(one(db, "SELECT status FROM channel_routes WHERE owner_user_id='u2'").status, "active");
    assert.equal(one(db, "SELECT status FROM conversations WHERE owner_user_id='u1'").status, "closed");
    assert.equal(one(db, "SELECT status FROM conversations WHERE owner_user_id='u2'").status, "active");
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='pending-u1'").status, "FAILED_FINAL");
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='sent-u1'").status, "SENT_ACCEPTED");
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='pending-u2'").status, "PENDING");
    assert.equal(one(db, "SELECT status FROM approvals WHERE owner_user_id='u1'").status, "superseded");
    assert.equal(one(db, "SELECT status FROM approvals WHERE owner_user_id='u2'").status, "pending");
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM user_profile WHERE user_id='u1'").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM user_profile WHERE user_id='u2'").n, 1);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM inbound_events WHERE owner_user_id='u1'").n, 1);
    assert.equal(all(db, "PRAGMA foreign_key_check").length, 0);
  } finally { db.close(); }
});

test("the erasure record holds no content", async () => {
  const { db, repo } = await setup();
  try {
    await repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW });
    const log = one(db, "SELECT * FROM erasure_log WHERE request_id='req-1'");
    assert.deepEqual({ ...log }, { request_id: "req-1", subject_user_id: "u1", payloads_erased: 3, method: "in_place_blanking", erased_at: NOW });
    const request = one(db, "SELECT * FROM erasure_requests WHERE request_id='req-1'");
    assert.equal(request.completed_at, NOW);
    const everything = JSON.stringify([
      all(db, "SELECT * FROM erasure_log"), all(db, "SELECT * FROM erasure_requests"),
      all(db, "SELECT * FROM erasure_grants"), all(db, "SELECT * FROM protected_payloads WHERE owner_user_id='u1'")
    ]);
    assert.doesNotMatch(everything, /SECRET|Name-u1/);
  } finally { db.close(); }
});

test("erasing twice leaves a second record with nothing left to erase", async () => {
  const { db, repo } = await setup();
  try {
    await repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW });
    const again = await repo.eraseSubject({ requestId: "req-2", subjectUserId: "u1", now: "2027-01-01T08:00:00.000Z" });
    assert.equal(again.payloadsErased, 0);
    assert.equal(one(db, "SELECT payloads_erased AS n FROM erasure_log WHERE request_id='req-2'").n, 0);
    assert.equal(one(db, "SELECT erased_at FROM protected_payloads WHERE payload_id='u1a'").erased_at, NOW);
  } finally { db.close(); }
});

test("a failure part way through changes nothing", async () => {
  const { db, repo } = await setup();
  try {
    db.exec("CREATE TRIGGER test_boom BEFORE UPDATE ON identities BEGIN SELECT RAISE(ABORT,'boom'); END");
    await assert.rejects(repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW }), /boom/);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_requests").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_grants").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM user_profile").n, 2);
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='pending-u1'").status, "PENDING");
  } finally { db.close(); }
});

test("an unknown person is refused and nothing is recorded", async () => {
  const { db, repo } = await setup();
  try {
    await assert.rejects(repo.eraseSubject({ requestId: "req-1", subjectUserId: "nobody", now: NOW }));
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_requests").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
  } finally { db.close(); }
});

test("the same phone number can register again as a new person with no old content", async () => {
  const { db, repo } = await setup();
  try {
    await repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW });
    db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES('u3','lookup-u1','key-1','active',?,?)").run(NOW, NOW);
    db.prepare("INSERT INTO channel_routes(route_id,owner_user_id,channel,address_payload_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES('route-u3','u3','whatsapp','u2r','lookup-u1','key-1','active',?,?)").run(NOW, NOW);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE owner_user_id='u3'").n, 0);
  } finally { db.close(); }
});

test("invalid erasure requests are rejected before anything runs", async () => {
  const { db, repo } = await setup();
  try {
    assert.throws(() => repo.prepareEraseSubject({ requestId: "", subjectUserId: "u1", now: NOW }), TypeError);
    assert.throws(() => repo.prepareEraseSubject({ requestId: "r", subjectUserId: "", now: NOW }), TypeError);
    assert.throws(() => repo.prepareEraseSubject({ requestId: "r", subjectUserId: "u1", now: "yesterday" }), TypeError);
    assert.throws(() => repo.prepareEraseSubject(), TypeError);
    assert.throws(() => createD1ErasureRepository({}), TypeError);
  } finally { db.close(); }
});

test("reading an erased payload fails closed with a clear code", async () => {
  const sealer = createAesGcmSealer({ keyProvider: { getEncryptionKey: async () => new Uint8Array(32).fill(7) } });
  const sealed = await sealer.seal({ ownerUserId: "u1", payloadId: "p1", purpose: "whatsapp-inbound", plaintext: "hello", keyId: "seal-1" });
  assert.equal(await sealer.open(sealed), "hello");
  const erased = { ...sealed, nonceB64: "", ciphertextB64: "", authTagB64: "" };
  await assert.rejects(sealer.open(erased), error => error.code === "PAYLOAD_ERASED");
});

test("erasure is only reachable from the privacy step, and only when the flag is on", async () => {
  const sources = [];
  const walk = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".js") && entry.name !== "erasure-repository.js") sources.push([path, await readFile(path, "utf8")]);
    }
  };
  await walk(new URL("../src/", import.meta.url).pathname);
  assert.ok(sources.length > 10);
  const callers = sources.filter(([, source]) => /eraseSubject|prepareEraseSubject|createD1ErasureRepository|erasure-repository/.test(source));
  assert.deepEqual(callers.map(([path]) => path.split("/src/")[1]).sort(),
    ["infrastructure/channel/runtime.js", "infrastructure/intake/privacy-eraser.js"]);
  const runtime = callers.find(([path]) => path.endsWith("channel/runtime.js"))[1];
  assert.match(runtime, /const privacyEnabled = env\.PRIVACY_COMMANDS === "on";/);
  assert.match(runtime, /privacyEnabled \? createPrivacyEraser\(/);
  assert.match(runtime, /privacyEnabled \? createD1PrivacyRepository\(/);
});

test("a request made from WhatsApp is refused unless its confirmation is ready", async () => {
  const { db, repo } = await setup();
  try {
    db.exec(await readFile(new URL("../migrations/0003_interpretation.sql", import.meta.url), "utf8"));
    db.exec(await readFile(new URL("../migrations/0004_intake.sql", import.meta.url), "utf8"));
    db.exec(await readFile(new URL("../migrations/0011_erasure_confirmations.sql", import.meta.url), "utf8"));
    const insert = "INSERT INTO erasure_confirmations(confirmation_id,subject_user_id,scope,code_hash,code_key_id,status,created_at,expires_at) VALUES(?,?,'all_content','hash','key-1',?,?,?)";
    db.prepare(insert).run("conf-pending", "u1", "pending", AT, NOW);
    await assert.rejects(repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW, confirmationId: "conf-pending" }));
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_requests").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
    db.prepare("UPDATE erasure_confirmations SET status='confirmed'").run();
    await assert.rejects(repo.eraseSubject({ requestId: "req-1", subjectUserId: "u2", now: NOW, confirmationId: "conf-pending" }));
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_requests").n, 0);
    const result = await repo.eraseSubject({ requestId: "req-1", subjectUserId: "u1", now: NOW, confirmationId: "conf-pending" });
    assert.equal(result.payloadsErased, 3);
    const row = one(db, "SELECT status,request_id,code_hash FROM erasure_confirmations WHERE confirmation_id='conf-pending'");
    assert.deepEqual({ ...row }, { status: "done", request_id: "req-1", code_hash: "" });
  } finally { db.close(); }
});

test("shared Core erasure also blanks Jobs ciphertext and wrapped DEKs", async () => {
  const { db, repo } = await setup();
  try {
    db.prepare(`INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,owner_user_id,
      conversation_id,payload_id,provider_timestamp,received_at,processing_status)
      VALUES('consent-reply-u1','whatsapp','consent-reply-u1','incomingMessageReceived','u1','c-u1','u1a',1,?,'IGNORED')`).run(NOW);
    db.prepare(`INSERT INTO jobs_consent_requests(request_id,owner_user_id,purpose,notice_version,notice_sha256,
      request_inbound_event_id,status,created_at,expires_at)
      VALUES('jobs-consent-u1','u1','CV_AND_JOB_SEARCH','jobs-consent-v1',?,'event-u1','PENDING',?,?)`)
      .run("a".repeat(64),AT,"2027-01-02T00:00:00.000Z");
    db.prepare(`UPDATE jobs_consent_requests SET reply_inbound_event_id='consent-reply-u1',
      status='ACCEPTED',accepted_at=?,consumed_at=? WHERE request_id='jobs-consent-u1'`).run(NOW,NOW);
    db.prepare(`INSERT INTO jobs_candidates(candidate_id,owner_user_id,status,created_at,updated_at,version,
      consent_id,consent_request_id,consent_purpose,consent_notice_version,consent_status,consent_accepted_at)
      VALUES('candidate-u1','u1','ACTIVE',?,?,1,'consent-id-u1','jobs-consent-u1',
      'CV_AND_JOB_SEARCH','jobs-consent-v1','ACTIVE',?)`).run(NOW,NOW,NOW);
    db.prepare(`INSERT INTO jobs_cv_intakes(intake_id,candidate_id,owner_user_id,status,started_at,last_activity_at,expires_at,ended_at,version) VALUES('jobs-intake-u1','candidate-u1','u1','ACTIVE',?,?,?,NULL,1)`).run(AT,AT,"2027-01-31T00:00:00.000Z");
    db.prepare(`INSERT INTO jobs_protected_payloads(payload_id,candidate_id,owner_user_id,purpose,key_id,algorithm,
      nonce_b64,ciphertext_b64,auth_tag_b64,wrapped_dek_nonce_b64,wrapped_dek_ciphertext_b64,
      wrapped_dek_auth_tag_b64,created_at,expires_at,intake_id)
      VALUES('jobs-payload-u1','candidate-u1','u1','IN_PROGRESS_CV_ANSWERS','seal-v1',
      'AES-256-GCM-ENVELOPE-V1','nonce','ciphertext','tag','wrapped-nonce','wrapped-key','wrapped-tag',?,?,?)`)
      .run(AT,"2027-01-31T00:00:00.000Z","jobs-intake-u1");
    const result=await repo.eraseSubject({requestId:"req-jobs-u1",subjectUserId:"u1",now:NOW});
    assert.equal(result.payloadsErased,4);
    const payload=one(db,"SELECT * FROM jobs_protected_payloads WHERE payload_id='jobs-payload-u1'");
    assert.equal(payload.ciphertext_b64,"");
    assert.equal(payload.wrapped_dek_ciphertext_b64,"");
    assert.equal(payload.erased_at,NOW);
    assert.equal(one(db,"SELECT COUNT(*) AS n FROM jobs_payload_erasure_grants WHERE request_id='req-jobs-u1'").n,1);
    assert.equal(one(db,"SELECT status FROM jobs_cv_intakes WHERE intake_id='jobs-intake-u1'").status,"ABANDONED");
  } finally { db.close(); }
});
