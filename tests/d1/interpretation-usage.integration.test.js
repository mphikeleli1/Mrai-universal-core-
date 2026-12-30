import { test,before,after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync } from "node:fs";
import { delimiter,dirname,join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createD1UsageGate } from "../../src/infrastructure/interpretation/d1-usage-gate.js";
import { createD1InterpretationJobRepository } from "../../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../../src/infrastructure/interpretation/runner.js";
import { createInterpretationSweeper } from "../../src/infrastructure/interpretation/sweeper.js";
import { createFakeInterpreter } from "../../src/infrastructure/interpretation/fake-interpreter.js";
import { createD1IntakeHandler } from "../../src/infrastructure/intake/handler.js";
import { createD1TaskRepository } from "../../src/infrastructure/d1/task-repository.js";
import { createD1ChannelOutboxRepository } from "../../src/infrastructure/d1/channel-outbox-repository.js";
import { createInterpretationFailureReplyService } from "../../src/infrastructure/interpretation/failure-reply-service.js";
import { createCapabilityRegistry } from "../../src/core/capabilities/registry.js";

function findWrangler() {
  for(const directory of (process.env.PATH??"").split(delimiter)) {
    const executable=join(directory,process.platform==="win32"?"wrangler.cmd":"wrangler");
    if(!existsSync(executable)) continue;
    try {
      const real=realpathSync(executable),root=dirname(dirname(real));
      return createRequire(join(root,"package.json")).resolve("wrangler");
    } catch {}
  }
  throw new Error("Wrangler was not found. Run this file through npm run test:d1.");
}
const wrangler=await import(pathToFileURL(findWrangler()).href);
const root=resolve(new URL("../..",import.meta.url).pathname);
const localDir=join(root,".local");
mkdirSync(localDir,{recursive:true});
const persistPath=mkdtempSync(join(localDir,"d1-interpretation-usage-"));
const configPath=join(root,"wrangler.jsonc");
let proxy,db;
const now="2026-12-29T10:00:00.000Z";
let id=0;
const idGenerator={next:()=>"interpretation-usage-"+(++id)};
const clock={now:()=>now};
let fixtureSequence=0;
let owner,conversation,inboundEvent,inboundPayload;
const informational={v:1,kind:"informational",language:"en",
  summary:"I can help with requests and questions.",capability_id:null,
  clarification:null,confidence:"medium",flags:[]};

before(async()=>{
  execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",persistPath],
    {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
  proxy=await wrangler.getPlatformProxy({configPath,persist:{path:join(persistPath,"v3")},remoteBindings:false});
  db=proxy.env.DB;
  await applyReviewedFixtureSql("20261228-testing-limits.sql");
  await applyReviewedFixtureSql("20261228-gemma4-cost-bounds.sql");
  await applyReviewedFixtureSql("20261229-gemma4-output-budget.sql");
});
after(async()=>{
  await proxy?.dispose?.();
  rmSync(persistPath,{recursive:true,force:true});
});

function splitSqlStatements(source) {
  const statements=[];
  let current="",quoted=false;
  for(let index=0;index<source.length;index++) {
    const character=source[index];
    if(character==="'") {
      current+=character;
      if(quoted && source[index+1]==="'") {
        current+=source[++index];
        continue;
      }
      quoted=!quoted;
    } else if(character===";" && !quoted) {
      if(current.trim()) statements.push(current.trim());
      current="";
    } else current+=character;
  }
  if(quoted) throw new Error("Unterminated SQL string in reviewed fixture");
  if(current.trim()) statements.push(current.trim());
  return statements;
}

async function applyReviewedFixtureSql(name) {
  const source=readFileSync(join(root,"sql/live-reviewed",name),"utf8").replace(/^--.*$/gm,"");
  for(const statement of splitSqlStatements(source)) await db.prepare(statement).run();
}

async function makeFixture(responses) {
  const suffix=String(++fixtureSequence);
  owner="real-usage-integration-user-"+suffix;
  conversation="real-usage-integration-conversation-"+suffix;
  inboundEvent="real-usage-integration-event-"+suffix;
  inboundPayload="real-usage-integration-inbound-payload-"+suffix;
  const plaintextByPayload=new Map();
  const payloadSealer={
    async seal({payloadId,ownerUserId,purpose,plaintext,keyId}) {
      plaintextByPayload.set(payloadId,plaintext);
      return {payloadId,ownerUserId,purpose,keyId,algorithm:"AES-256-GCM",
        nonceB64:"bm9uY2U=",ciphertextB64:"Y2lwaGVydGV4dA==",authTagB64:"YXV0aFRhZw=="};
    },
    async open({payloadId}) {
      if(!plaintextByPayload.has(payloadId)) throw new Error("sealed fixture payload missing");
      return plaintextByPayload.get(payloadId);
    }
  };

  await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(owner,"lookup-real-usage-"+fixtureSequence,"lookup-key",now,now).run();
  await db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind(conversation,owner,now,now).run();
  const sealed=await payloadSealer.seal({payloadId:inboundPayload,ownerUserId:owner,
    purpose:"whatsapp-inbound",plaintext:JSON.stringify({type:"text",text:"What can you do?"}),keyId:"seal-key"});
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(inboundPayload,owner,"whatsapp-inbound","seal-key",sealed.algorithm,
      sealed.nonceB64,sealed.ciphertextB64,sealed.authTagB64,now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,
     conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind(inboundEvent,"provider-real-usage-message-"+fixtureSequence,owner,conversation,inboundPayload,1798548000,now).run();

  const jobRepository=createD1InterpretationJobRepository(db,{clock,idGenerator});
  assert.equal(await jobRepository.createRecentJobs({limit:10}),1,
    "the real inbound-event query creates the interpretation job");
  const usageGate=createD1UsageGate({db,clock,idGenerator});
  const interpreterPort=createFakeInterpreter({responses});
  const runner=createInterpretationRunner({
    jobRepository,interpreterPort,usageGate,payloadSealer,activeSealKeyId:"seal-key",
    clock,idGenerator,appEnv:"test",enforcement:"off",enabled:"on"
  });
  const taskRepository=createD1TaskRepository(db,{now:()=>new Date(now)});
  const intakeHandler=createD1IntakeHandler({
    db,taskRepository,payloadSealer,activeSealKeyId:"seal-key",clock,idGenerator,
    capabilityRegistry:createCapabilityRegistry([]),enabled:"on"
  });
  return {jobRepository,usageGate,interpreterPort,runner,intakeHandler,payloadSealer};
}

async function assertUsageConfigurationLoaded() {
  const policy=await db.prepare("SELECT policy_version_id FROM usage_policy_versions WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  const weight=await db.prepare("SELECT weight_milli FROM operation_weights WHERE op_type='interpretation_text' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  const localWeight=await db.prepare("SELECT weight_milli FROM operation_weights WHERE op_type='local_result' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  assert.ok(policy?.policy_version_id,"usage policy is loaded");
  assert.ok(weight?.weight_milli>0,"interpretation operation weight is loaded");
  assert.equal(localWeight?.weight_milli,0,"local-result operation weight is loaded");
  const historicalBounds=await db.prepare("SELECT model_role,max_output_tokens,worst_case_cost_micro_zar FROM operation_cost_bounds WHERE op_type='interpretation_text' AND effective_from='2026-12-28T00:00:00.000Z' ORDER BY model_role").all();
  assert.deepEqual(historicalBounds.results,[
    {model_role:"fallback",max_output_tokens:400,worst_case_cost_micro_zar:40379},
    {model_role:"primary",max_output_tokens:400,worst_case_cost_micro_zar:40379},
    {model_role:"primary_retry",max_output_tokens:400,worst_case_cost_micro_zar:40379}
  ],"28 December Gemma bounds remain as historical rows");
  const activeBounds=await db.prepare("SELECT model_role,max_output_tokens,worst_case_cost_micro_zar FROM operation_cost_bounds WHERE op_type='interpretation_text' AND effective_from=(SELECT MAX(b2.effective_from) FROM operation_cost_bounds b2 WHERE b2.op_type='interpretation_text' AND b2.model_role=operation_cost_bounds.model_role AND b2.effective_from<=?) ORDER BY model_role").bind(now).all();
  assert.deepEqual(activeBounds.results,[
    {model_role:"fallback",max_output_tokens:2000,worst_case_cost_micro_zar:49106},
    {model_role:"primary",max_output_tokens:2000,worst_case_cost_micro_zar:49106},
    {model_role:"primary_retry",max_output_tokens:2000,worst_case_cost_micro_zar:49106}
  ],"29 December 2,000-token bounds are active at the test clock");
  const limits=await db.prepare("SELECT kind,limit_cost_micro_zar FROM platform_limits WHERE effective_from='2026-12-28T00:00:00.000Z' ORDER BY kind").all();
  assert.deepEqual(limits.results,[
    {kind:"day",limit_cost_micro_zar:1000000000000},
    {kind:"month",limit_cost_micro_zar:1000000000000}
  ]);
}

async function costWindows() {
  const day=now.slice(0,10)+"T00:00:00.000Z";
  const month=now.slice(0,7)+"-01T00:00:00.000Z";
  return {
    day:await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start=?").bind(day).first(),
    month:await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='month' AND window_start=?").bind(month).first()
  };
}

test("allowance denial finalises with a recoverable outbox reply and creates no reservation or ledger entry",async()=>{
  const fixture=await makeFixture([{outcome:"ok",raw:JSON.stringify(informational)}]);
  const policy=await db.prepare("SELECT policy_version_id,period_utc_offset_minutes FROM usage_policy_versions WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1")
    .bind(now).first();
  const offset=Number(policy.period_utc_offset_minutes);
  const shifted=new Date(Date.parse(now)+offset*60000);
  const periodStart=new Date(Date.UTC(shifted.getUTCFullYear(),shifted.getUTCMonth(),1)-offset*60000).toISOString();
  const periodEnd=new Date(Date.UTC(shifted.getUTCFullYear(),shifted.getUTCMonth()+1,1)-offset*60000).toISOString();
  await db.prepare(`INSERT INTO usage_periods
    (period_id,user_id,period_start,period_end,policy_version_id,included_milli,used_milli,reserved_milli)
    VALUES(?,?,? ,?, ?,0,0,0)`)
    .bind(idGenerator.next(),owner,periodStart,periodEnd,policy.policy_version_id).run();

  const result=await fixture.runner.runOne();
  assert.equal(result.status,"failed");
  assert.equal(result.reason,"ALLOWANCE_EXHAUSTED");
  assert.equal(fixture.interpreterPort.calls,0,"denied work never calls the AI");
  const job=await db.prepare("SELECT job_id,status FROM interpretation_jobs WHERE inbound_event_id=?")
    .bind(inboundEvent).first();
  assert.equal(job.status,"FAILED_FINAL");
  const reservationCount=await db.prepare("SELECT COUNT(*) AS count FROM usage_reservations WHERE job_id=?")
    .bind(job.job_id).first();
  assert.equal(reservationCount.count,0,"denial creates no reservation");
  const ledgerCount=await db.prepare("SELECT COUNT(*) AS count FROM usage_ledger WHERE user_id=?")
    .bind(owner).first();
  assert.equal(ledgerCount.count,0,"denial creates no ledger entry");

  const failureReplies=createInterpretationFailureReplyService({
    jobRepository:fixture.jobRepository,
    outboxRepository:createD1ChannelOutboxRepository(db),
    payloadSealer:fixture.payloadSealer,activeSealKeyId:"seal-key",clock,idGenerator
  });
  await db.prepare("UPDATE interpretation_jobs SET updated_at=? WHERE job_id=?")
    .bind(new Date(Date.parse(now)-2*60*60*1000).toISOString(),job.job_id).run();
  assert.deepEqual(await failureReplies.enqueuePendingFinalFailures(),{examined:0,enqueued:0},
    "a failure older than the one-hour notification window is never messaged");
  await db.prepare("UPDATE interpretation_jobs SET updated_at=? WHERE job_id=?").bind(now,job.job_id).run();
  assert.deepEqual(await failureReplies.enqueuePendingFinalFailures(),{examined:1,enqueued:1});
  await db.prepare("UPDATE outbound_messages SET status='UNKNOWN' WHERE idempotency_key=?")
    .bind("jobfail:"+job.job_id).run();
  assert.deepEqual(await failureReplies.enqueuePendingFinalFailures(),{examined:0,enqueued:0},
    "an existing UNKNOWN outbox row must never cause a second enqueue");
  const reply=await db.prepare("SELECT idempotency_key,status FROM outbound_messages WHERE idempotency_key=?")
    .bind("jobfail:"+job.job_id).first();
  assert.equal(reply.status,"UNKNOWN");
});

test("overlapping interpretation runs produce one AI execution and one committed reservation",async()=>{
  const fixture=await makeFixture([{outcome:"ok",raw:JSON.stringify(informational)}]);
  const results=await Promise.all([fixture.runner.runOne(),fixture.runner.runOne()]);
  assert.equal(results.filter(result=>result.status==="done").length,1);
  assert.equal(fixture.interpreterPort.calls,1,"only the winning claim may call the AI");
  const job=await db.prepare("SELECT job_id,status FROM interpretation_jobs WHERE inbound_event_id=?")
    .bind(inboundEvent).first();
  assert.equal(job.status,"DONE");
  const reservations=await db.prepare("SELECT reservation_id,status FROM usage_reservations WHERE job_id=?")
    .bind(job.job_id).all();
  assert.equal(reservations.results.length,1);
  assert.equal(reservations.results[0].status,"COMMITTED");
  const ledger=await db.prepare("SELECT kind FROM usage_ledger WHERE reservation_id=? ORDER BY rowid")
    .bind(reservations.results[0].reservation_id).all();
  assert.deepEqual(ledger.results.map(row=>row.kind),["RESERVE","COMMIT"],
    "the losing concurrent claim must not release the winner's reservation");
});

test("real UsageGate commits a plain or fenced interpretation from inbound event through Core outbox",async()=>{
  await assertUsageConfigurationLoaded();
  for(const [label,raw] of [
    ["plain JSON",JSON.stringify(informational)],
    ["single complete JSON fence","\x60\x60\x60json\n"+JSON.stringify(informational)+"\n\x60\x60\x60"]
  ]) {
    const fixture=await makeFixture([{outcome:"ok",raw}]);
    const result=await fixture.runner.runOne();
      assert.equal(result.status,"done",label+" runner completes");
      assert.equal(await fixture.jobRepository.createRecentJobs({limit:10}),0,"no duplicate job is created");
      const handled=await fixture.intakeHandler.handlePending({limit:10});
      assert.equal(handled.handled,1,label+" Core intake handles the interpretation");
      assert.equal(fixture.interpreterPort.calls,1,label+" makes exactly one AI call");

      const job=await db.prepare("SELECT status FROM interpretation_jobs WHERE inbound_event_id=?").bind(inboundEvent).first();
      assert.equal(job.status,"DONE",label+" job is DONE");
      const reservation=await db.prepare("SELECT reservation_id,status,est_cost_micro_zar FROM usage_reservations WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id=?)").bind(inboundEvent).first();
      assert.equal(reservation.status,"COMMITTED",label+" real UsageGate reservation is COMMITTED");
      assert.equal(reservation.est_cost_micro_zar,147318,"all three active 29 December role bounds are reserved");
      const allocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservation.reservation_id).first();
      assert.equal(allocation.status,"COMMITTED",label+" allocation is COMMITTED");
      const ledger=await db.prepare("SELECT kind,cost_micro_zar FROM usage_ledger WHERE reservation_id=? ORDER BY created_at,rowid").bind(reservation.reservation_id).all();
      assert.equal(ledger.results.length,2,label+" has exactly two ledger rows and no extras");
      assert.deepEqual(ledger.results,[
        {kind:"RESERVE",cost_micro_zar:147318},
        {kind:"COMMIT",cost_micro_zar:49106}
      ],label+" records RESERVE before the primary-attempt COMMIT");
      const attempted=await db.prepare(`SELECT COUNT(*) AS attempt_count,MIN(a.model_role) AS attempted_role,
        SUM((SELECT b.worst_case_cost_micro_zar FROM operation_cost_bounds b
          WHERE b.op_type='interpretation_text' AND b.model_role=a.model_role
            AND b.effective_from<=a.attempted_at ORDER BY b.effective_from DESC LIMIT 1)) AS attempted_cost_micro_zar
        FROM interpretation_attempts a JOIN usage_reservations r ON r.job_id=a.job_id
        WHERE r.reservation_id=? AND a.attempted_at>=r.created_at
          AND a.model_role IN ('primary','primary_retry','fallback')`).bind(reservation.reservation_id).first();
      assert.equal(attempted.attempt_count,1,label+" records one model attempt");
      assert.equal(attempted.attempted_role,"primary",label+" records the primary role");
      assert.equal(attempted.attempted_cost_micro_zar,49106,label+" primary attempt uses the active 29 December bound");
      const windows=await costWindows();
      for(const kind of ["day","month"]) {
        assert.equal(windows[kind].reserved_cost_micro_zar,0,label+" "+kind+" reservation is settled");
      }
      const interpretation=await db.prepare("SELECT interpretation_id FROM interpretations WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id=?)").bind(inboundEvent).first();
      const outbox=await db.prepare("SELECT idempotency_key,status FROM outbound_messages WHERE idempotency_key LIKE ?").bind("intake:"+interpretation.interpretation_id+":%").all();
      assert.equal(outbox.results.length,1,label+" queues exactly one Core reply");
      assert.equal(outbox.results[0].idempotency_key,"intake:"+interpretation.interpretation_id+":reply");
      assert.equal(outbox.results[0].status,"PENDING");
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?").bind(interpretation.interpretation_id).first()).n,1);
  }
});

test("real UsageGate releases every reservation after three invalid interpreter attempts and queues no reply",async()=>{
  await assertUsageConfigurationLoaded();
  const fixture=await makeFixture([
    {outcome:"ok",raw:"not JSON"},
    {outcome:"ok",raw:"not JSON"},
    {outcome:"ok",raw:"not JSON"}
  ]);
  const result=await fixture.runner.runOne();
    assert.equal(result.status,"failed");
    assert.equal(result.reason,"ATTEMPTS_EXHAUSTED");
    assert.equal(fixture.interpreterPort.calls,3,"invalid output is attempted once for each configured role");
    const job=await db.prepare("SELECT job_id,status,attempt_count FROM interpretation_jobs WHERE inbound_event_id=?").bind(inboundEvent).first();
    assert.equal(job.status,"FAILED_FINAL");
    const reservations=await db.prepare("SELECT reservation_id,status FROM usage_reservations WHERE job_id=?").bind(job.job_id).all();
    assert.equal(reservations.results.length,1,"one reservation covers the three model attempts");
    assert.ok(reservations.results.every(row=>row.status==="RELEASED"));
    const allocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservations.results[0].reservation_id).first();
    assert.equal(allocation.status,"RELEASED");
    const reservationId=reservations.results[0].reservation_id;
    const ledger=await db.prepare("SELECT kind,cost_micro_zar FROM usage_ledger WHERE reservation_id=? ORDER BY created_at,rowid").bind(reservationId).all();
    assert.equal(ledger.results.length,2,"failed job has exactly two ledger rows and no extras");
    assert.deepEqual(ledger.results,[
      {kind:"RESERVE",cost_micro_zar:147318},
      {kind:"RELEASE",cost_micro_zar:147318}
    ],"RESERVE precedes RELEASE for the failed three-attempt reservation");
    const attempted=await db.prepare(`SELECT COUNT(*) AS attempt_count,COUNT(DISTINCT a.model_role) AS role_count,
      SUM((SELECT b.worst_case_cost_micro_zar FROM operation_cost_bounds b
        WHERE b.op_type='interpretation_text' AND b.model_role=a.model_role
          AND b.effective_from<=a.attempted_at ORDER BY b.effective_from DESC LIMIT 1)) AS attempted_cost_micro_zar
      FROM interpretation_attempts a JOIN usage_reservations r ON r.job_id=a.job_id
      WHERE r.reservation_id=? AND a.attempted_at>=r.created_at
        AND a.model_role IN ('primary','primary_retry','fallback')`).bind(reservationId).first();
    assert.equal(attempted.attempt_count,3,"all three configured model roles were attempted");
    assert.equal(attempted.role_count,3,"each configured model role was attempted once");
    assert.equal(attempted.attempted_cost_micro_zar,147318,"three attempts sum to the three active role bounds");
    const windows=await costWindows();
    for(const kind of ["day","month"]) {
      assert.equal(windows[kind].reserved_cost_micro_zar,0,kind+" reservation is released");
    }
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE conversation_id=?").bind(conversation).first()).n,0);
});


test("GLM reviewed SQL preserves active daily and monthly platform limits",async()=>{
  await applyReviewedFixtureSql("20261229-glm47-output-budget.sql");
  const active=await db.prepare(`SELECT p.kind,p.limit_cost_micro_zar
    FROM platform_limits p
    WHERE p.effective_from=(
      SELECT MAX(p2.effective_from) FROM platform_limits p2
      WHERE p2.kind=p.kind AND p2.effective_from<=?
    )
    ORDER BY p.kind`).bind(now).all();
  assert.deepEqual(active.results,[
    {kind:"day",limit_cost_micro_zar:1000000000000},
    {kind:"month",limit_cost_micro_zar:1000000000000}
  ],"the active GLM configuration retains the existing 1,000,000,000,000 micro-ZAR day and month ceilings");
  const audit=await db.prepare("SELECT audit_id,after_hash FROM config_audit WHERE audit_id IN (?,?) ORDER BY audit_id").bind(
    "live-platform-limit-day-20261229","live-platform-limit-month-20261229").all();
  assert.deepEqual(audit.results,[
    {audit_id:"live-platform-limit-day-20261229",after_hash:"7af49f13ee31dd31fad48948227ebcf3994158cd73968125b10d5dc5d3a271c1"},
    {audit_id:"live-platform-limit-month-20261229",after_hash:"ccdfc70560726b17504f68ff18562d0552aa71e4913d490fc7bbc54225e6b1a6"}
  ],"the reviewed platform-limit audit hashes match the inserted rows");
});


test("D1 sweep finalises user A allowance denial and still completes user B eligible job",async()=>{
  const fixture=await makeFixture([{outcome:"ok",raw:JSON.stringify(informational)}]);
  const ownerB="real-usage-integration-user-B-"+(++fixtureSequence);
  const conversationB="real-usage-integration-conversation-B-"+fixtureSequence;
  const inboundEventB="real-usage-integration-event-B-"+fixtureSequence;
  const inboundPayloadB="real-usage-integration-payload-B-"+fixtureSequence;
  await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(ownerB,"lookup-real-usage-B-"+fixtureSequence,"lookup-key",now,now).run();
  await db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind(conversationB,ownerB,now,now).run();
  const sealedB=await fixture.payloadSealer.seal({payloadId:inboundPayloadB,ownerUserId:ownerB,
    purpose:"whatsapp-inbound",plaintext:JSON.stringify({type:"text",text:"What can you do?"}),keyId:"seal-key"});
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(inboundPayloadB,ownerB,"whatsapp-inbound","seal-key",sealedB.algorithm,
      sealedB.nonceB64,sealedB.ciphertextB64,sealedB.authTagB64,now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,
     conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind(inboundEventB,"provider-real-usage-message-B-"+fixtureSequence,ownerB,conversationB,inboundPayloadB,1798548000,now).run();
  assert.equal(await fixture.jobRepository.createRecentJobs({limit:10}),1);
  const gate={
    async reserve({ownerUserId}) {
      if(ownerUserId===owner) return {allowed:false,reason:"ALLOWANCE_EXHAUSTED"};
      return {allowed:true,reservationId:"reservation-user-B"};
    },
    prepareCommit(){return [];},
    prepareRelease(){return [];},
    reservationGuard(){return {sql:"1=1",params:[]};}
  };
  const runner=createInterpretationRunner({
    jobRepository:fixture.jobRepository,interpreterPort:fixture.interpreterPort,usageGate:gate,
    payloadSealer:fixture.payloadSealer,activeSealKeyId:"seal-key",clock,idGenerator,
    appEnv:"test",enforcement:"off",enabled:"on"
  });
  const sweeper=createInterpretationSweeper({
    jobRepository:fixture.jobRepository,runner,usageGate:gate,enabled:"on"
  });
  const result=await sweeper.run();
  assert.equal(result.processed,2,"both the definitive denial and eligible job are handled");
  assert.equal(fixture.interpreterPort.calls,1,"only user B reaches the AI");
  const statuses=await db.prepare(`SELECT owner_user_id,status FROM interpretation_jobs
    WHERE inbound_event_id IN (?,?) ORDER BY owner_user_id`).bind(inboundEvent,inboundEventB).all();
  assert.deepEqual(statuses.results,[
    {owner_user_id:owner,status:"FAILED_FINAL"},
    {owner_user_id:ownerB,status:"DONE"}
  ]);
  const deniedReservations=await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id=?)")
    .bind(inboundEvent).first();
  assert.equal(deniedReservations.n,0,"user A denial creates no reservation");
});
