import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createD1PrivacyRepository } from "../src/infrastructure/d1/privacy-repository.js";
import { createD1ErasureRepository } from "../src/infrastructure/d1/erasure-repository.js";
import { createPrivacyCommands } from "../src/infrastructure/intake/privacy-commands.js";
import { createPrivacyEraser } from "../src/infrastructure/intake/privacy-eraser.js";
import { createIntakeSweeper } from "../src/infrastructure/intake/sweeper.js";
import { createD1IntakeHandler } from "../src/infrastructure/intake/handler.js";
import { createHmacHasher } from "../src/infrastructure/crypto/hmac-hasher.js";
import { PRIVACY_TEXT } from "../src/core/messages/message-catalogue.js";

const AT = "2026-12-26T08:00:00.000Z";
const NOW = "2027-01-01T07:00:00.000Z";
const LATER = "2027-01-01T07:11:00.000Z";
const MUCH_LATER = "2027-01-01T07:16:00.000Z";

function d1Adapter(database) {
  const make = sql => {
    let params = [];
    const statement = {
      bind(...values) { params = values; return statement; },
      run() { const result = database.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; },
      first() { return database.prepare(sql).get(...params) ?? null; },
      all() { return { results: database.prepare(sql).all(...params) }; }
    };
    return statement;
  };
  return {
    prepare: make,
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

const one = (db, sql, ...args) => db.prepare(sql).get(...args);
const all = (db, sql, ...args) => db.prepare(sql).all(...args);

async function setup() {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_core_foundation.sql", "0002_channel_ingress.sql", "0003_interpretation.sql", "0004_intake.sql",
    "0009_user_profile.sql", "0010_erasure.sql", "0011_erasure_confirmations.sql", "0012_jobs_candidate_foundation.sql", "0013_jobs_inbound_route_binding.sql", "0014_jobs_cv_intake_and_retention.sql"]) {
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
    db.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,'session','SENT_ACCEPTED',?,?,?)")
      .run("sent-" + user, "c-" + user, user, user + "b", "key-sent-" + user, AT, AT);
    db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',?,?,?,1,?,'RECEIVED_PENDING_INTERPRETATION')")
      .run("event-" + user, "provider-" + user, user, "c-" + user, user + "a", AT);
    db.prepare("INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at) VALUES(?,?,1,0,?,?)")
      .run(user, "Name-" + user, AT, AT);
  }
  const adapter = d1Adapter(db);
  const state = { now: NOW };
  const clock = { now: () => state.now };
  let counter = 0;
  const idGenerator = { next: () => "id-" + (++counter) };
  const privacyRepository = createD1PrivacyRepository(adapter);
  const hasher = createHmacHasher({ keyProvider: { getHmacKey: async () => new Uint8Array(32).fill(3) } });
  const commands = createPrivacyCommands({
    db: adapter, payloadSealer: { open: async () => "" }, privacyRepository, hasher, hmacKeyId: "hmac-1",
    clock, idGenerator, cryptoImpl: { getRandomValues(buffer) { buffer[0] = 482913; return buffer; } },
    loadText: async record => record.text
  });
  const eraser = createPrivacyEraser({
    privacyRepository, erasureRepository: createD1ErasureRepository(adapter), clock, idGenerator
  });

  // Saves a reply the way the intake handler does: reply first, then the linked statements.
  function apply(result, user, replyId) {
    adapter.batch([
      ...result.statements,
      adapter.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,'whatsapp-outbound','seal-1','AES-256-GCM','nonce',?,'tag',?)")
        .bind("pay-" + replyId, user, "REPLY-" + replyId, state.now),
      adapter.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,'session','PENDING',?,?,?)")
        .bind(replyId, "c-" + user, user, "pay-" + replyId, "key-" + replyId, state.now, state.now),
      ...result.afterOutbound
    ]);
  }
  async function say(user, text, replyId) {
    const result = await commands.tryHandle({ record: { owner_user_id: user, text }, replyOutboundId: replyId });
    if (result) apply(result, user, replyId);
    return result;
  }
  return { db, state, say, eraser, commands, adapter };
}

const confirmation = (db, id = null) => one(db, id
  ? "SELECT * FROM erasure_confirmations WHERE confirmation_id=?"
  : "SELECT * FROM erasure_confirmations ORDER BY created_at DESC, rowid DESC LIMIT 1", ...(id ? [id] : []));

test("asking to delete gives a one-time code and stores only its hash", async () => {
  const { db, say } = await setup();
  try {
    const result = await say("u1", "delete my data", "o1");
    assert.match(result.reply, /reply with: DELETE 482913\n/);
    const row = confirmation(db);
    assert.equal(row.status, "pending");
    assert.equal(row.subject_user_id, "u1");
    assert.equal(row.code_key_id, "hmac-1");
    assert.match(row.code_hash, /^[0-9a-f]{64}$/);
    assert.equal(row.expires_at, "2027-01-01T07:10:00.000Z");
    assert.doesNotMatch(JSON.stringify(all(db, "SELECT * FROM erasure_confirmations")), /482913/);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
  } finally { db.close(); }
});

test("asking what is kept shows counts, dates and the saved name, never message text", async () => {
  const { db, say } = await setup();
  try {
    const result = await say("u1", "what do you keep about me", "o1");
    assert.match(result.reply, /Your saved name: \*Name-u1\*/);
    assert.match(result.reply, /1 message from you and 1 reply from me, since 26 December 2026\./);
    assert.doesNotMatch(result.reply, /SECRET/);
    assert.equal(result.statements.length, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_confirmations").n, 0);
  } finally { db.close(); }
});

test("other messages, including name commands and a plain yes, are left alone", async () => {
  const { db, commands } = await setup();
  try {
    for (const text of ["Hi", "yes", "ok", "forget my name", "call me Sipho", "delete my name", "DELETE 48291"]) {
      assert.equal(await commands.tryHandle({ record: { owner_user_id: "u1", text }, replyOutboundId: "o" }), null, text);
    }
    assert.equal(await commands.tryHandle({ record: { owner_user_id: "u1", text: null }, replyOutboundId: "o" }), null);
  } finally { db.close(); }
});

test("three wrong codes cancel the request, and a later code does nothing", async () => {
  const { db, say } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    assert.match((await say("u1", "DELETE 000000", "o2")).reply, /You have 2 tries left/);
    assert.match((await say("u1", "DELETE 111111", "o3")).reply, /You have 1 try left/);
    assert.match((await say("u1", "DELETE 222222", "o4")).reply, /cancelled the request/);
    const row = confirmation(db);
    assert.equal(row.status, "cancelled");
    assert.equal(row.failed_attempts, 3);
    assert.match((await say("u1", "DELETE 482913", "o5")).reply, /no delete request open/);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
  } finally { db.close(); }
});

test("a code that arrives after the time is up does nothing", async () => {
  const { db, say, state } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    state.now = LATER;
    assert.match((await say("u1", "DELETE 482913", "o2")).reply, /run out of time/);
    assert.equal(confirmation(db).status, "expired");
  } finally { db.close(); }
});

test("a code from one person never works for another", async () => {
  const { db, say } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    assert.match((await say("u2", "DELETE 482913", "o2")).reply, /no delete request open/);
    assert.equal(confirmation(db).status, "pending");
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_confirmations WHERE subject_user_id='u2'").n, 0);
  } finally { db.close(); }
});

test("a new request replaces an open one, and only the newest one applies", async () => {
  const { db, say, commands } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    await say("u1", "delete my data", "o2");
    assert.equal(all(db, "SELECT status FROM erasure_confirmations WHERE subject_user_id='u1' ORDER BY rowid").map(row => row.status).join(), "cancelled,pending");
    const still = await commands.tryHandle({ record: { owner_user_id: "u1", text: "DELETE 482913" }, replyOutboundId: "o3" });
    assert.match(still.reply, /Done\./);
  } finally { db.close(); }
});

test("the right code queues one goodbye and a repeat does not queue another", async () => {
  const { db, say } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    const done = await say("u1", "DELETE 482913", "o2");
    assert.match(done.reply, /started deleting what I keep about you/);
    const row = confirmation(db);
    assert.equal(row.status, "confirmed");
    assert.equal(row.farewell_outbound_id, "o2");
    assert.equal(row.confirmed_at, NOW);
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='o2'").status, "PENDING");
    const again = await say("u1", "DELETE 482913", "o3");
    assert.match(again.reply, /already deleting/);
    assert.equal(again.afterOutbound.length, 0);
    assert.match((await say("u1", "delete my data", "o4")).reply, /already deleting/);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM erasure_confirmations").n, 1);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
  } finally { db.close(); }
});

test("a confirmation that did not apply stops the goodbye from being queued", async () => {
  const { db, say, commands, adapter, state } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    const result = await commands.tryHandle({ record: { owner_user_id: "u1", text: "DELETE 482913" }, replyOutboundId: "o2" });
    db.prepare("UPDATE erasure_confirmations SET status='cancelled'").run();
    assert.throws(() => adapter.batch([
      adapter.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES('pay-o2','u1','whatsapp-outbound','seal-1','AES-256-GCM','n','t','t',?)").bind(state.now),
      adapter.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,created_at,updated_at) VALUES('o2','c-u1','u1','pay-o2','session','PENDING','key-o2',?,?)").bind(state.now, state.now),
      ...result.afterOutbound
    ]));
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM outbound_messages WHERE outbound_message_id='o2'").n, 0);
  } finally { db.close(); }
});

test("erasure waits for the goodbye to leave the queue, then erases once", async () => {
  const { db, say, eraser, state } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    await say("u1", "DELETE 482913", "o2");
    assert.deepEqual({ ...(await eraser.run()) }, { due: 0, erased: 0 });
    assert.equal(confirmation(db).status, "confirmed");

    db.prepare("UPDATE outbound_messages SET status='SENT_ACCEPTED' WHERE outbound_message_id='o2'").run();
    state.now = "2027-01-01T07:02:00.000Z";
    assert.deepEqual({ ...(await eraser.run()) }, { due: 1, erased: 1 });
    const row = confirmation(db);
    assert.equal(row.status, "done");
    assert.equal(row.code_hash, "");
    assert.ok(row.request_id);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE owner_user_id='u1' AND erased_at IS NULL").n, 0);
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE owner_user_id='u2' AND erased_at IS NOT NULL").n, 0);
    assert.equal(one(db, "SELECT status FROM identities WHERE user_id='u1'").status, "closed");
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM user_profile WHERE user_id='u1'").n, 0);
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='o2'").status, "SENT_ACCEPTED");
    assert.deepEqual({ ...(await eraser.run()) }, { due: 0, erased: 0 });
    assert.doesNotMatch(JSON.stringify(all(db, "SELECT * FROM erasure_confirmations")), /482913/);
  } finally { db.close(); }
});

test("an unknown send result does not hold erasure back, and nothing is resent", async () => {
  const { db, say, eraser } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    await say("u1", "DELETE 482913", "o2");
    db.prepare("UPDATE outbound_messages SET status='UNKNOWN' WHERE outbound_message_id='o2'").run();
    assert.equal((await eraser.run()).erased, 1);
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='o2'").status, "UNKNOWN");
  } finally { db.close(); }
});

test("a goodbye stuck in the queue for 15 minutes no longer holds erasure back", async () => {
  const { db, say, eraser, state } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    await say("u1", "DELETE 482913", "o2");
    state.now = "2027-01-01T07:14:00.000Z";
    assert.equal((await eraser.run()).erased, 0);
    state.now = MUCH_LATER;
    assert.equal((await eraser.run()).erased, 1);
    assert.equal(one(db, "SELECT status FROM outbound_messages WHERE outbound_message_id='o2'").status, "FAILED_FINAL");
    assert.equal(confirmation(db).status, "done");
  } finally { db.close(); }
});

test("a request that was never confirmed just runs out and erases nothing", async () => {
  const { db, say, eraser, state } = await setup();
  try {
    await say("u1", "delete my data", "o1");
    state.now = LATER;
    assert.deepEqual({ ...(await eraser.run()) }, { due: 0, erased: 0 });
    assert.equal(confirmation(db).status, "expired");
    assert.equal(one(db, "SELECT COUNT(*) AS n FROM protected_payloads WHERE erased_at IS NOT NULL").n, 0);
  } finally { db.close(); }
});

test("the intake sweeper keeps its result unless the privacy step is on, and survives its failure", async () => {
  const db = { prepare() { return { bind() { return { all: async () => ({ results: [] }) }; } }; } };
  const base = {
    db, handler: { handlePending: async () => ({ handled: 3 }) }, taskRepository: { transition() {} },
    clock: { now: () => NOW }, idGenerator: { next: () => "x" }, enabled: "on"
  };
  assert.deepEqual({ ...(await createIntakeSweeper(base).run()) }, { handled: 3, expired: 0, disabled: false, jobsExpired: 0 });
  const withEraser = createIntakeSweeper({ ...base, privacyEraser: { run: async () => ({ erased: 2 }) } });
  assert.deepEqual({ ...(await withEraser.run()) }, { handled: 3, expired: 0, disabled: false, jobsExpired: 0, erased: 2 });
  const warn = console.warn;
  const seen = [];
  console.warn = (...args) => seen.push(args.join(" "));
  try {
    const failing = createIntakeSweeper({ ...base, privacyEraser: { run: async () => { throw new Error("boom with a private detail"); } } });
    assert.deepEqual({ ...(await failing.run()) }, { handled: 3, expired: 0, disabled: false, jobsExpired: 0, erased: 0 });
  } finally { console.warn = warn; }
  assert.deepEqual(seen, ["PRIVACY_ERASE_STEP_FAILED"]);
  assert.throws(() => createIntakeSweeper({ ...base, privacyEraser: {} }), TypeError);
});

test("the intake handler accepts no privacy commands by default, and only a complete one when given", async () => {
  const deps = {
    db: { prepare() {}, batch() {} }, taskRepository: { prepareCreate() {}, prepareTransition() {} },
    payloadSealer: { open() {}, seal() {} }, activeSealKeyId: "k", clock: { now: () => NOW },
    idGenerator: { next: () => "x" }, capabilityRegistry: { get() {} }, enabled: "on"
  };
  assert.ok(createD1IntakeHandler(deps));
  assert.ok(createD1IntakeHandler({ ...deps, privacyCommands: { tryHandle() {} } }));
  assert.throws(() => createD1IntakeHandler({ ...deps, privacyCommands: {} }), TypeError);
  const source = await readFile(new URL("../src/infrastructure/intake/handler.js", import.meta.url), "utf8");
  assert.match(source, /if \(privacyCommands && !checked\.value\.flags\.includes\("emergency"\)\)/);
  assert.match(source, /PRIVACY_COMMAND_FAILED/);
});

test("the privacy code never repeats catalogue wording and logs only fixed codes", async () => {
  const sentences = [];
  for (const value of Object.values(PRIVACY_TEXT)) {
    const text = typeof value === "function" ? value("Xyz") : value;
    for (const line of String(text).split("\n")) if (line.length >= 12) sentences.push(line.trim());
  }
  for (const file of ["core/privacy/privacy-rules.js", "infrastructure/intake/privacy-commands.js",
    "infrastructure/intake/privacy-eraser.js", "infrastructure/d1/privacy-repository.js"]) {
    const source = await readFile(new URL("../src/" + file, import.meta.url), "utf8");
    for (const sentence of sentences) assert.equal(source.includes(sentence), false, file + " repeats catalogue wording");
    for (const call of source.matchAll(/console\.\w+\(([^)]*)\)/g)) assert.match(call[1], /^"[A-Z_]+"$/, file);
  }
});
