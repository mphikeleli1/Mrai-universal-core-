import test from "node:test";
import assert from "node:assert/strict";
import { readdir,readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createDurableJobsCandidateConsentFlow } from "../src/core/jobs/candidate-consent.js";
import { createD1JobsConsentRepository } from "../src/infrastructure/d1/jobs-consent-repository.js";
import { createD1JobsProtectedPayloadRepository } from "../src/infrastructure/d1/jobs-protected-payload-repository.js";
import { createEnvelopePayloadSealer } from "../src/infrastructure/crypto/envelope-payload-sealer.js";
import { webcrypto } from "node:crypto";

const T0="2027-01-01T10:00:00.000Z",T1="2027-01-01T10:01:00.000Z";
const sealedFields=["payloadId","ownerUserId","purpose","keyId","algorithm","nonceB64","ciphertextB64","authTagB64","wrappedDekNonceB64","wrappedDekCiphertextB64","wrappedDekAuthTagB64","createdAt","expiresAt","erasedAt"];
const cryptoRecord=record=>Object.fromEntries(sealedFields.map(key=>[key,record[key]]));
const NOTICE="Synthetic test notice for durable Jobs consent. This is not approved live legal wording.";
function d1(db){
 return {
  prepare(sql){return {bind(...args){return {
   async first(){return db.prepare(sql).get(...args)??null;},
   async all(){return {results:db.prepare(sql).all(...args)};},
   async run(){const r=db.prepare(sql).run(...args);return {meta:{changes:Number(r.changes)}};}
  };}};},
  async batch(stmts){return stmts.map(s=>s.run());}
 };
}
async function database(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../migrations/",import.meta.url);
 for(const name of (await readdir(dir)).filter(x=>x.endsWith(".sql")).sort())db.exec(await readFile(new URL("../migrations/"+name,import.meta.url),"utf8"));
 return db;
}
function seedOwner(db,owner="owner-1"){
 db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
 .run(owner,"hash-"+owner,"hmac-v1",T0,T0);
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
async function trustedContext(owner,eventName,messageText){
 let n=0;
 const ingress=createChannelIngress({
  channelPort:{parseInbound:()=>({kind:"message",contentType:"text",content:{text:messageText},senderChatId:"27820001111@c.us",providerMessageId:eventName,providerTimestamp:1798797600})},
  hmac:{digest:async()=> "hash"},
  routeRepository:{findActiveByLookupHashes:async()=>({ownerUserId:owner,status:"active"})},
  conversationRepository:{findOrCreateActive:async()=>({conversationId:"conversation-"+owner})},
  payloadSealer:{seal:async()=>({payloadId:"ignored",ownerUserId:owner,purpose:"whatsapp-inbound",keyId:"seal-v1",algorithm:"AES-256-GCM",nonceB64:"n",ciphertextB64:"c",authTagB64:"t"})},
  inboundRepository:{countRecentMessages:async()=>0,insertMessage:async()=>({inserted:true}),insertStatus:async()=>({inserted:true})},
  clock:{now:()=>messageText==="origin"?T0:T1},
  idGenerator:{next:()=> "event-"+eventName+"-"+(++n)},
  lookupKeyIds:["hmac-v1"],activeSealKeyId:"seal-v1"
 });
 const result=await ingress.receive({});
 assert.equal(result.status,"received");
 return result.identityContext;
}
function persistInbound(db,context,eventName){
 db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?) ON CONFLICT(conversation_id) DO NOTHING")
 .run(context.conversationId,context.ownerUserId,T0,T0);
 db.prepare(`INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,owner_user_id,
 conversation_id,payload_id,provider_timestamp,received_at,processing_status)
 VALUES(?,'whatsapp',?,'incomingMessageReceived',?,?,NULL,1798797600,?,'IGNORED')`)
 .run(context.inboundEventId,eventName,context.ownerUserId,context.conversationId,context.receivedAt);
}
test("D1 consent survives flow reconstruction and accepts one exact trusted reply only once",async()=>{
 const db=await database();seedOwner(db);
 const origin=await trustedContext("owner-1","origin","origin");persistInbound(db,origin,"origin");
 const repo=createD1JobsConsentRepository(d1(db));
 const firstFlow=createDurableJobsCandidateConsentFlow({repository:repo,noticeText:NOTICE,noticeVersion:"jobs-consent-v1",clock:{now:()=>T0},cryptoImpl:webcrypto,verifyNoticeSent:async()=>true});
 const request=await firstFlow.createRequest({identityContext:origin,requestId:"jobs-request-1"});
 assert.equal((await repo.getPendingByOwner("owner-1","CV_AND_JOB_SEARCH")).request_id,request.requestId);
 // Reconstruct the flow as if a Worker isolate restarted. No in-memory request is reused.
 const restartedFlow=createDurableJobsCandidateConsentFlow({repository:repo,noticeText:NOTICE,noticeVersion:"jobs-consent-v1",clock:{now:()=>T1},cryptoImpl:webcrypto,verifyNoticeSent:async()=>true});
 const restored=await restartedFlow.getCurrentRequest({identityContext:origin});
 assert.equal(restored.requestId,request.requestId);
 const reply=await trustedContext("owner-1","reply","I AGREE TO CV AND JOB SEARCH");persistInbound(db,reply,"reply");
 const evidence=await restartedFlow.accept({identityContext:reply,request:restored,displayedText:NOTICE});
 assert.equal(evidence.requestId,request.requestId);
 assert.equal((await repo.getPendingByOwner("owner-1","CV_AND_JOB_SEARCH")),null);
 await assert.rejects(()=>restartedFlow.accept({identityContext:reply,request:restored,displayedText:NOTICE}),/already been used/u);
 db.close();
});
test("D1 consent rejects wrong owner, stale request and altered notice/reply",async()=>{
 const db=await database();seedOwner(db);seedOwner(db,"owner-2");
 const origin=await trustedContext("owner-1","origin2","origin");persistInbound(db,origin,"origin2");
 const repo=createD1JobsConsentRepository(d1(db));
 const flow=createDurableJobsCandidateConsentFlow({repository:repo,noticeText:NOTICE,noticeVersion:"jobs-consent-v1",clock:{now:()=>T1},cryptoImpl:webcrypto,verifyNoticeSent:async()=>true});
 const req=await flow.createRequest({identityContext:origin,requestId:"jobs-request-2"});
 const other=await trustedContext("owner-2","other","I AGREE TO CV AND JOB SEARCH");persistInbound(db,other,"other");
 await assert.rejects(()=>flow.accept({identityContext:other,request:req,displayedText:NOTICE}),/another Core identity/u);
 const bad=await trustedContext("owner-1","bad","YES");persistInbound(db,bad,"bad");
 await assert.rejects(()=>flow.accept({identityContext:bad,request:req,displayedText:"altered"}),/approved consent notice/u);
 await assert.rejects(()=>flow.accept({identityContext:bad,request:req,displayedText:NOTICE}),/Exact consent phrase/u);
 const duplicateBad=await trustedContext("owner-1","bad","YES");
 await assert.rejects(()=>flow.accept({identityContext:duplicateBad,request:req,displayedText:NOTICE}),/Exact consent phrase/u);
 assert.equal((await repo.getPendingByOwner("owner-1","CV_AND_JOB_SEARCH")).failed_attempts,1);
 const badTwo=await trustedContext("owner-1","bad-two","NO");persistInbound(db,badTwo,"bad-two");
 const badThree=await trustedContext("owner-1","bad-three","NOT ACCEPTED");persistInbound(db,badThree,"bad-three");
 await assert.rejects(()=>flow.accept({identityContext:badTwo,request:req,displayedText:NOTICE}),/Exact consent phrase/u);
 await assert.rejects(()=>flow.accept({identityContext:badThree,request:req,displayedText:NOTICE}),/Exact consent phrase/u);
 assert.equal((await repo.getPendingByOwner("owner-1","CV_AND_JOB_SEARCH")).failed_attempts,3);
 assert.equal(await flow.getCurrentRequest({identityContext:origin}),null);
 const correctAfterLimit=await trustedContext("owner-1","correct-after-limit","I AGREE TO CV AND JOB SEARCH");
 await assert.rejects(()=>flow.accept({identityContext:correctAfterLimit,request:req,displayedText:NOTICE}),/no longer pending/u);
 db.close();
});
test("Jobs payload repository persists envelope records, owner-scopes reads and permits wrapped-DEK rotation only",async()=>{
 const db=await database();seedOwner(db);
 const origin=await trustedContext("owner-1","origin3","origin");persistInbound(db,origin,"origin3");
 const repo=createD1JobsConsentRepository(d1(db));
 const flow=createDurableJobsCandidateConsentFlow({repository:repo,noticeText:NOTICE,noticeVersion:"jobs-consent-v1",clock:{now:()=>T1},cryptoImpl:webcrypto,verifyNoticeSent:async()=>true});
 const req=await flow.createRequest({identityContext:origin,requestId:"jobs-request-3"});
 const reply=await trustedContext("owner-1","reply3","I AGREE TO CV AND JOB SEARCH");persistInbound(db,reply,"reply3");
 const evidence=await flow.accept({identityContext:reply,request:req,displayedText:NOTICE});
 db.prepare(`INSERT INTO jobs_candidates(candidate_id,owner_user_id,status,created_at,updated_at,version,
 consent_id,consent_request_id,consent_purpose,consent_notice_version,consent_status,consent_accepted_at)
 VALUES('candidate-1','owner-1','ACTIVE',?,?,1,'consent-1',?,'CV_AND_JOB_SEARCH','jobs-consent-v1','ACTIVE',?)`)
 .run(T1,T1,evidence.requestId,evidence.acceptedAt);
 const keys={ "seal-v1":new Uint8Array(32).fill(1),"seal-v2":new Uint8Array(32).fill(2) };
 const sealer=createEnvelopePayloadSealer({keyProvider:{getEncryptionKey:async keyId=>new Uint8Array(keys[keyId])},cryptoImpl:webcrypto});
 const sealed=await sealer.seal({payloadId:"payload-1",ownerUserId:"owner-1",purpose:"IN_PROGRESS_CV_ANSWERS",keyId:"seal-v1",plaintext:"synthetic CV answers",createdAt:T1,expiresAt:"2027-01-31T10:01:00.000Z"});
 const intakeId=seedActiveIntake(db,{intakeId:"intake-payload-1",candidateId:"candidate-1",ownerUserId:"owner-1",now:T1});
 const payloadRepo=createD1JobsProtectedPayloadRepository(d1(db));
 await payloadRepo.insert({...sealed,candidateId:"candidate-1",intakeId});
 const saved=await payloadRepo.getOwned({payloadId:"payload-1",ownerUserId:"owner-1",candidateId:"candidate-1",purpose:"IN_PROGRESS_CV_ANSWERS"});
 assert.equal(await sealer.open(cryptoRecord(saved)),"synthetic CV answers");
 const rotated=await sealer.rewrap(cryptoRecord(saved),"seal-v2");
 assert.equal(await payloadRepo.replaceOwned({payloadId:"payload-1",ownerUserId:"owner-1",candidateId:"candidate-1",purpose:saved.purpose,record:rotated}),true);
 const after=await payloadRepo.getOwned({payloadId:"payload-1",ownerUserId:"owner-1",candidateId:"candidate-1",purpose:saved.purpose});
 assert.equal(after.keyId,"seal-v2");
 assert.equal(await sealer.open(cryptoRecord(after)),"synthetic CV answers");
 assert.equal(await payloadRepo.getOwned({payloadId:"payload-1",ownerUserId:"owner-2",candidateId:"candidate-1",purpose:saved.purpose}),null);
 db.close();
});


test("durable consent, candidate enrolment and encrypted CV storage work as one synthetic D1 journey",async()=>{
 const db=await database();seedOwner(db);
 const origin=await trustedContext("owner-1","e2e-origin","origin");persistInbound(db,origin,"e2e-origin");
 const consentRepository=createD1JobsConsentRepository(d1(db));
 const consentFlow=createDurableJobsCandidateConsentFlow({
  repository:consentRepository,noticeText:NOTICE,noticeVersion:"jobs-consent-v1",
  clock:{now:()=>T1},cryptoImpl:webcrypto,verifyNoticeSent:async()=>true
 });
 const request=await consentFlow.createRequest({identityContext:origin,requestId:"e2e-consent-request"});
 const reply=await trustedContext("owner-1","e2e-reply","I AGREE TO CV AND JOB SEARCH");persistInbound(db,reply,"e2e-reply");
 const evidence=await consentFlow.accept({identityContext:reply,request,displayedText:NOTICE});
 const candidateRepository=(await import("../src/infrastructure/d1/jobs-candidate-repository.js")).createD1JobsCandidateRepository(d1(db));
 const {createJobsCandidateEnrollmentService}=await import("../src/core/jobs/candidate-enrollment.js");
 let sequence=0;
 const enrollment=createJobsCandidateEnrollmentService({
  repository:candidateRepository,idGenerator:{next:()=>["candidate-e2e","consent-e2e"][sequence++]},
  clock:{now:()=>T1}
 });
 const enrolled=await enrollment.enroll({identityContext:reply,consentEvidence:evidence});
 assert.equal(enrolled.status,"ENROLLED");
 const keys={"seal-v1":new Uint8Array(32).fill(7)};
 const sealer=createEnvelopePayloadSealer({keyProvider:{getEncryptionKey:async keyId=>new Uint8Array(keys[keyId])},cryptoImpl:webcrypto});
 const payloadRepository=createD1JobsProtectedPayloadRepository(d1(db));
 const {createJobsProtectedPayloadLifecycle}=await import("../src/core/jobs/protected-payload-lifecycle.js");
 const lifecycle=createJobsProtectedPayloadLifecycle({
  candidateRepository,payloadRepository,sealer,idGenerator:{next:()=>"cv-payload-e2e"},
  clock:{now:()=>T1},activeKeyId:"seal-v1"
 });
 const intakeId=seedActiveIntake(db,{intakeId:"intake-cv-payload",candidateId:enrolled.candidateId,ownerUserId:"owner-1",now:T1});
  const created=await lifecycle.create({identityContext:reply,purpose:"IN_PROGRESS_CV_ANSWERS",intakeId,plaintext:"Synthetic candidate CV answers"});
 assert.equal(created.status,"CREATED");
 assert.equal(await lifecycle.read({identityContext:reply,payloadId:created.payloadId,purpose:"IN_PROGRESS_CV_ANSWERS"}),"Synthetic candidate CV answers");
 const other=await trustedContext("owner-2","e2e-other","hello");
 assert.equal(await lifecycle.read({identityContext:other,payloadId:created.payloadId,purpose:"IN_PROGRESS_CV_ANSWERS"}),null);
 assert.deepEqual(await enrollment.revokeCurrentCandidateConsent(reply),{revoked:true,candidatePaused:true});
 assert.equal(await lifecycle.read({identityContext:reply,payloadId:created.payloadId,purpose:"IN_PROGRESS_CV_ANSWERS"}),null);
 db.close();
});
