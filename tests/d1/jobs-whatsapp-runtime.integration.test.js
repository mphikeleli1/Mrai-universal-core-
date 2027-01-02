import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import { createChannelRuntime } from "../../src/infrastructure/channel/runtime.js";
import { createEnvKeyProvider } from "../../src/infrastructure/crypto/env-key-provider.js";
import { createAesGcmSealer } from "../../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../../src/infrastructure/crypto/hmac-hasher.js";
import { createEnvelopePayloadSealer } from "../../src/infrastructure/crypto/envelope-payload-sealer.js";

const HMAC_ID="hmac-jobs-test";
const SEAL_ID="seal-jobs-test";
const TOKEN="jobs-runtime-test-token";
const NOTICE="Synthetic consent notice for isolated runtime testing. Not approved live legal wording.";
const VERSION="jobs-consent-v1";
const OWNER="jobs-owner-1";
const OTHER="jobs-owner-2";
const CHAT="27820001111@c.us";
const OTHER_CHAT="27820002222@c.us";

function base64url(seed) {
  const bytes=Uint8Array.from({length:32},(_,i)=>(seed+i)&255);
  let binary="";
  for(const byte of bytes)binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
}
function d1Adapter(database) {
  return {
    prepare(sql) {
      let params=[];
      return {
        sql,
        bind(...values){params=values;return this;},
        run(){const r=database.prepare(sql).run(...params);return {meta:{changes:Number(r.changes)}};},
        first(){return database.prepare(sql).get(...params)??null;},
        all(){return {results:database.prepare(sql).all(...params)};}
      };
    },
    batch(statements) {
      database.exec("BEGIN");
      try {
        const results=statements.map(statement=>statement.run());
        database.exec("COMMIT");
        return results;
      } catch(error) {
        database.exec("ROLLBACK");
        throw error;
      }
    }
  };
}
async function fixture({jobsEnabled=true,noticeConfigured=true}={}) {
  const database=new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys=ON");
  const migrations=(await readdir(new URL("../../migrations/",import.meta.url))).filter(x=>x.endsWith(".sql")).sort();
  for(const name of migrations)database.exec(await readFile(new URL("../../migrations/"+name,import.meta.url),"utf8"));
  const env={
    DB:d1Adapter(database),
    MRAI_HMAC_KEYS:JSON.stringify({[HMAC_ID]:base64url(1)}),
    MRAI_SEAL_KEYS:JSON.stringify({[SEAL_ID]:base64url(2)}),
    MRAI_ACTIVE_HMAC_KEY_ID:HMAC_ID,
    MRAI_ACTIVE_SEAL_KEY_ID:SEAL_ID,
    GREEN_API_WEBHOOK_TOKEN:TOKEN,
    GREEN_API_INSTANCE_ID:"jobs-test-instance",
    GREEN_API_API_TOKEN:"jobs-test-api-token",
    GREEN_API_BASE_URL:"https://api.green-api.com",
    CORE_REPLIES:"on",
    INTERPRETER_ENABLED:"off",
    OUTBOUND_ENABLED:"on",
    ...(jobsEnabled?{JOBS_ENABLED:"on"}:{}),
    ...(noticeConfigured?{JOBS_CONSENT_NOTICE_TEXT:NOTICE,JOBS_CONSENT_NOTICE_VERSION:VERSION}:{})
  };
  const keyProvider=createEnvKeyProvider(env);
  const coreSealer=createAesGcmSealer({keyProvider,cryptoImpl:webcrypto});
  const hmac=createHmacHasher({keyProvider,cryptoImpl:webcrypto});
  const now=new Date().toISOString();
  for(const [owner,chat,routeId,seed] of [[OWNER,CHAT,"jobs-route-1",11],[OTHER,OTHER_CHAT,"jobs-route-2",21]]) {
    const lookupHash=await hmac.digest(HMAC_ID,chat.replace(/@c\.us$/u,""));
    const address=await coreSealer.seal({
      ownerUserId:owner,payloadId:"route-address-"+owner,purpose:"whatsapp-route-address",
      plaintext:JSON.stringify({v:1,chatId:chat}),keyId:SEAL_ID
    });
    database.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at,version) VALUES(?,?,?,'active',?,?,1)")
      .run(owner,lookupHash,HMAC_ID,now,now);
    database.prepare(`INSERT INTO protected_payloads
      (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,NULL)`)
      .run(address.payloadId,address.ownerUserId,address.purpose,address.keyId,address.algorithm,address.nonceB64,address.ciphertextB64,address.authTagB64,now);
    database.prepare(`INSERT INTO channel_routes(route_id,owner_user_id,channel,address_payload_id,lookup_hash,lookup_key_id,status,created_at,updated_at)
      VALUES(?,?,'whatsapp',?,?,?,'active',?,?)`)
      .run(routeId,owner,address.payloadId,lookupHash,HMAC_ID,now,now);
  }
  let providerSequence=0;
  const fetchImpl=async()=>({ok:true,status:200,json:async()=>({idMessage:"fake-provider-"+(++providerSequence)})});
  const runtime=createChannelRuntime(env,{fetchImpl});
  return {database,env,keyProvider,coreSealer,runtime,restart(){return createChannelRuntime(env,{fetchImpl});}};
}
async function ingest(f,owner,chat,id,text) {
  const result=await f.runtime.ingress.receive({
    typeWebhook:"incomingMessageReceived",
    timestamp:Math.floor(Date.now()/1000),
    idMessage:id,
    senderData:{chatId:chat},
    messageData:{typeMessage:"textMessage",textMessageData:{textMessage:text}}
  });
  assert.equal(result.status,"received");
  assert.equal(result.identityContext.ownerUserId,owner);
  return result.identityContext;
}
async function addInterpretation(f,context,{kind="propose",capabilityId="cv_and_applications"}={}) {
  const jobId="job-"+context.inboundEventId;
  const interpretationId="interpretation-"+context.inboundEventId;
  const payloadId="result-"+context.inboundEventId;
  const now=new Date().toISOString();
  const result={
    v:1,kind,language:"en",summary:"CV intake request",
    capability_id:kind==="informational"?null:capabilityId,
    clarification:null,confidence:"high",flags:[]
  };
  const sealed=await f.coreSealer.seal({
    ownerUserId:context.ownerUserId,payloadId,purpose:"interpretation-result",
    plaintext:JSON.stringify(result),keyId:SEAL_ID
  });
  await f.env.DB.batch([
    f.env.DB.prepare(`INSERT INTO protected_payloads
      (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,NULL)`)
      .bind(sealed.payloadId,sealed.ownerUserId,sealed.purpose,sealed.keyId,sealed.algorithm,sealed.nonceB64,sealed.ciphertextB64,sealed.authTagB64,now),
    f.env.DB.prepare(`INSERT INTO interpretation_jobs
      (job_id,inbound_event_id,owner_user_id,status,created_at,updated_at,version)
      VALUES(?,?,?,'DONE',?,?,1)`).bind(jobId,context.inboundEventId,context.ownerUserId,now,now),
    f.env.DB.prepare(`INSERT INTO interpretations
      (interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at)
      VALUES(?,?,?,?,1,?,?,?)`).bind(interpretationId,jobId,context.ownerUserId,payloadId,kind,"high",now)
  ]);
  return interpretationId;
}
function count(db,sql,...args){return Number(db.prepare(sql).get(...args).n);}
function seedActiveIntake(db,{intakeId,candidateId,ownerUserId,now}) {
 db.prepare(`INSERT INTO jobs_cv_intakes(
  intake_id,candidate_id,owner_user_id,status,started_at,last_activity_at,expires_at,ended_at,version
 ) VALUES(?,?,?,'ACTIVE',?,?,?,NULL,1)`).run(
  intakeId,candidateId,ownerUserId,now,now,
  new Date(Date.parse(now)+30*86400000).toISOString()
 );
 return intakeId;
}
async function createOwnerFixture(){
  const f=await fixture();
  return f;
}


test("JOB-025 happy path: consent notice, exact reply, candidate enrolment and encrypted CV readback",async()=>{
  const f=await createOwnerFixture();
  try {
    const start=await ingest(f,OWNER,CHAT,"jobs-start","Start CV intake");
    const startId=await addInterpretation(f,start);
    await f.runtime.intakeSweeper.run();
    await f.runtime.drain();
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests"),1);
    const request=f.database.prepare("SELECT request_id FROM jobs_consent_requests WHERE owner_user_id=?").get(OWNER);
    const notice=f.database.prepare("SELECT status FROM outbound_messages WHERE idempotency_key=?")
      .get("jobs-consent:"+request.request_id+":notice");
    assert.equal(notice.status,"SENT_ACCEPTED");

    const reply=await ingest(f,OWNER,CHAT,"jobs-consent-reply","I AGREE TO CV AND JOB SEARCH");
    const replyId=await addInterpretation(f,reply,{kind:"informational"});
    await f.runtime.intakeSweeper.run();
    await f.runtime.drain();
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id=?",OWNER),1);
    const candidate=f.database.prepare("SELECT candidate_id FROM jobs_candidates WHERE owner_user_id=?").get(OWNER);
    seedActiveIntake(f.database,{intakeId:"jobs-cv-intake-1",candidateId:candidate.candidate_id,ownerUserId:OWNER,now:new Date().toISOString()});

    const answerText="I worked as a site supervisor for three years.";
    const answer=await ingest(f,OWNER,CHAT,"jobs-cv-answer",answerText);
    const answerId=await addInterpretation(f,answer);
    await f.runtime.intakeSweeper.run();
    await f.runtime.drain();
    const row=f.database.prepare("SELECT * FROM jobs_protected_payloads WHERE owner_user_id=? AND purpose='IN_PROGRESS_CV_ANSWERS'").get(OWNER);
    assert.ok(row);
    assert.equal(row.ciphertext_b64.includes(answerText),false);
    const envelope=createEnvelopePayloadSealer({keyProvider:f.keyProvider,cryptoImpl:webcrypto});
    const clear=await envelope.open({
      payloadId:row.payload_id,ownerUserId:row.owner_user_id,purpose:row.purpose,keyId:row.key_id,
      algorithm:row.algorithm,nonceB64:row.nonce_b64,ciphertextB64:row.ciphertext_b64,
      authTagB64:row.auth_tag_b64,wrappedDekNonceB64:row.wrapped_dek_nonce_b64,
      wrappedDekCiphertextB64:row.wrapped_dek_ciphertext_b64,wrappedDekAuthTagB64:row.wrapped_dek_auth_tag_b64,
      createdAt:row.created_at,expiresAt:row.expires_at,erasedAt:row.erased_at
    });
    const saved=JSON.parse(clear);
    assert.equal(saved.inboundEventId,answer.inboundEventId);
    assert.equal(saved.answer,answerText);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling"),3);
  } finally { f.database.close(); }
});

test("JOB-025 restart/replay: consent request, acceptance and enrolment remain idempotent across runtime reconstruction",async()=>{
  const f=await createOwnerFixture();
  try {
    const start=await ingest(f,OWNER,CHAT,"jobs-restart-start","Start CV intake");
    const startId=await addInterpretation(f,start);
    assert.equal((await f.runtime.jobsIntake.handle(startId)).kind,"consent_requested");
    const request=f.database.prepare("SELECT request_id FROM jobs_consent_requests WHERE owner_user_id=?").get(OWNER);
    await f.runtime.drain();
    assert.equal(f.database.prepare("SELECT status FROM outbound_messages WHERE idempotency_key=?")
      .get("jobs-consent:"+request.request_id+":notice").status,"SENT_ACCEPTED");
    f.runtime=f.restart();
    assert.equal((await f.runtime.jobsIntake.handle(startId)).kind,"consent_requested");
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests"),1);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages WHERE idempotency_key LIKE 'jobs-consent:%'"),1);

    const reply=await ingest(f,OWNER,CHAT,"jobs-restart-reply","I AGREE TO CV AND JOB SEARCH");
    const replyId=await addInterpretation(f,reply,{kind:"informational"});
    assert.equal((await f.runtime.jobsIntake.handle(replyId)).kind,"enrolled");
    f.runtime=f.restart();
    assert.equal((await f.runtime.jobsIntake.handle(replyId)).kind,"consent_recovery");
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id=?",OWNER),1);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages WHERE idempotency_key=?", "jobs:"+reply.inboundEventId+":reply"),1);
  } finally { f.database.close(); }
});

test("JOB-025 revoked-route race: revoked route blocks Jobs writes and outbox enqueue",async()=>{
  const f=await createOwnerFixture();
  try {
    const context=await ingest(f,OWNER,CHAT,"jobs-revoked-route","Start CV intake");
    const interpretationId=await addInterpretation(f,context);
    f.database.prepare("UPDATE channel_routes SET status='revoked' WHERE route_id='jobs-route-1'").run();
    await assert.rejects(()=>f.runtime.intakeHandler.handleOne(interpretationId),/JOBS_EVENT_UNVERIFIED/u);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling"),0);
  } finally { f.database.close(); }
});

test("JOB-025 wrong-owner route: route ownership mismatch fails closed before Jobs writes",async()=>{
  const f=await createOwnerFixture();
  try {
    const context=await ingest(f,OWNER,CHAT,"jobs-wrong-owner-route","Start CV intake");
    const interpretationId=await addInterpretation(f,context);
    f.database.prepare("UPDATE inbound_events SET route_id='jobs-route-2' WHERE event_id=?").run(context.inboundEventId);
    await assert.rejects(()=>f.runtime.intakeHandler.handleOne(interpretationId),/JOBS_EVENT_UNVERIFIED/u);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling"),0);
  } finally { f.database.close(); }
});

test("JOB-025 NULL route binding: historical/unbound event fails closed before Jobs writes",async()=>{
  const f=await createOwnerFixture();
  try {
    const context=await ingest(f,OWNER,CHAT,"jobs-null-route","Start CV intake");
    const interpretationId=await addInterpretation(f,context);
    f.database.prepare("UPDATE inbound_events SET route_id=NULL WHERE event_id=?").run(context.inboundEventId);
    await assert.rejects(()=>f.runtime.intakeHandler.handleOne(interpretationId),/JOBS_EVENT_UNVERIFIED/u);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling"),0);
  } finally { f.database.close(); }
});

test("JOBS_ENABLED defaults off and requires explicit notice configuration when enabled",async()=>{
  const f=await fixture({jobsEnabled:false,noticeConfigured:false});
  try {
    assert.equal(f.runtime.jobsEnabled,false);
    assert.equal(f.runtime.jobsIntake,null);
    assert.throws(()=>createChannelRuntime({...f.env,JOBS_ENABLED:"on"}),/Approved Jobs consent notice text and version are required/u);
  } finally { f.database.close(); }
});


test("JOB-025 pending consent does not capture unrelated messages",async()=>{
  const f=await createOwnerFixture();
  try {
    const start=await ingest(f,OWNER,CHAT,"jobs-unrelated-start","Start CV intake");
    await addInterpretation(f,start);
    await f.runtime.intakeSweeper.run();
    const unrelated=await ingest(f,OWNER,CHAT,"jobs-unrelated-message","What is the weather today?");
    const unrelatedId=await addInterpretation(f,unrelated,{kind:"informational"});
    await f.runtime.intakeSweeper.run();
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id=?",OWNER),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_attempts"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM outbound_messages WHERE idempotency_key=?",
      "intake:"+unrelatedId+":reply"),1);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?",unrelatedId),1);
  } finally { f.database.close(); }
});

test("JOB-025 reply received before provider acceptance cannot grant consent when processed later",async()=>{
  const f=await createOwnerFixture();
  try {
    const start=await ingest(f,OWNER,CHAT,"jobs-early-start","Start CV intake");
    await addInterpretation(f,start);
    await f.runtime.intakeSweeper.run();
    const request=f.database.prepare("SELECT request_id FROM jobs_consent_requests WHERE owner_user_id=?").get(OWNER);
    const early=await ingest(f,OWNER,CHAT,"jobs-early-consent-reply","I AGREE TO CV AND JOB SEARCH");
    const earlyId=await addInterpretation(f,early,{kind:"informational"});
    await f.runtime.drain();
    const attempt=f.database.prepare(`SELECT a.attempted_at FROM outbound_attempts a
      JOIN outbound_messages o ON o.outbound_message_id=a.outbound_message_id
      WHERE o.idempotency_key=? AND a.outcome='accepted'`)
      .get("jobs-consent:"+request.request_id+":notice");
    assert.ok(attempt);
    assert.ok(Date.parse(attempt.attempted_at)>Date.parse(early.receivedAt));
    await f.runtime.intakeSweeper.run();
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id=?",OWNER),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM jobs_consent_requests WHERE status='ACCEPTED'"),0);
    assert.equal(count(f.database,"SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?",earlyId),1);
  } finally { f.database.close(); }
});
