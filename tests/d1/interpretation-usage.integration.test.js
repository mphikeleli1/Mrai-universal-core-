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
import { createFakeInterpreter } from "../../src/infrastructure/interpretation/fake-interpreter.js";
import { createD1IntakeHandler } from "../../src/infrastructure/intake/handler.js";
import { createD1TaskRepository } from "../../src/infrastructure/d1/task-repository.js";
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
const owner="real-usage-integration-user";
const conversation="real-usage-integration-conversation";
const inboundEvent="real-usage-integration-event";
const inboundPayload="real-usage-integration-inbound-payload";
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
});
after(async()=>{
  await proxy?.dispose?.();
  rmSync(persistPath,{recursive:true,force:true});
});

async function applyReviewedFixtureSql(name) {
  const source=readFileSync(join(root,"sql/live-reviewed",name),"utf8").replace(/^--.*$/gm,"");
  const statements=source.split(";").map(value=>value.trim()).filter(Boolean);
  for(const statement of statements) await db.prepare(statement).run();
}

async function makeFixture(responses) {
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
    .bind(owner,"lookup-real-usage","lookup-key",now,now).run();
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
    .bind(inboundEvent,"provider-real-usage-message",owner,conversation,inboundPayload,1798548000,now).run();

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
  return {jobRepository,usageGate,interpreterPort,runner,intakeHandler};
}

async function assertUsageConfigurationLoaded() {
  const policy=await db.prepare("SELECT policy_version_id FROM usage_policy_versions WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  const weight=await db.prepare("SELECT weight_milli FROM operation_weights WHERE op_type='interpretation_text' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  const localWeight=await db.prepare("SELECT weight_milli FROM operation_weights WHERE op_type='local_result' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(now).first();
  assert.ok(policy?.policy_version_id,"usage policy is loaded");
  assert.ok(weight?.weight_milli>0,"interpretation operation weight is loaded");
  assert.equal(localWeight?.weight_milli,0,"local-result operation weight is loaded");
  const bounds=await db.prepare("SELECT model_role,worst_case_cost_micro_zar FROM operation_cost_bounds WHERE op_type='interpretation_text' AND effective_from='2026-12-28T00:00:00.000Z' ORDER BY model_role").all();
  assert.deepEqual(bounds.results.map(row=>row.model_role),["fallback","primary","primary_retry"]);
  assert.ok(bounds.results.every(row=>row.worst_case_cost_micro_zar===40379),"Gemma cost bounds are loaded");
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

test("real UsageGate commits a plain or fenced interpretation from inbound event through Core outbox",async()=>{
  await assertUsageConfigurationLoaded();
  for(const [label,raw] of [
    ["plain JSON",JSON.stringify(informational)],
    ["single complete JSON fence","\x60\x60\x60json\n"+JSON.stringify(informational)+"\n\x60\x60\x60"]
  ]) {
    const suffix=label==="plain JSON"?"plain":"fenced";
    const fixture=await makeFixture([{outcome:"ok",raw}]);
    try {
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
      assert.equal(reservation.est_cost_micro_zar,121137,"all three Gemma role bounds are reserved");
      const allocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservation.reservation_id).first();
      assert.equal(allocation.status,"COMMITTED",label+" allocation is COMMITTED");
      const ledger=await db.prepare("SELECT kind,cost_micro_zar FROM usage_ledger WHERE reservation_id=?").bind(reservation.reservation_id).all();
      assert.deepEqual(ledger.results,[{kind:"COMMIT",cost_micro_zar:40379}],label+" has one actual-cost COMMIT ledger row");
      const windows=await costWindows();
      for(const kind of ["day","month"]) {
        assert.equal(windows[kind].reserved_cost_micro_zar,0,label+" "+kind+" reservation is settled");
        assert.equal(windows[kind].actual_cost_micro_zar,40379,label+" "+kind+" window records the primary attempt cost");
      }
      const interpretation=await db.prepare("SELECT interpretation_id FROM interpretations WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id=?)").bind(inboundEvent).first();
      const outbox=await db.prepare("SELECT idempotency_key,status FROM outbound_messages WHERE idempotency_key LIKE ?").bind("intake:"+interpretation.interpretation_id+":%").all();
      assert.equal(outbox.results.length,1,label+" queues exactly one Core reply");
      assert.equal(outbox.results[0].idempotency_key,"intake:"+interpretation.interpretation_id+":reply");
      assert.equal(outbox.results[0].status,"PENDING");
      assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?").bind(interpretation.interpretation_id).then(row=>row.n),1);
    } finally {
      // Each fixture shares this test's local D1 database; isolate subsequent case by clearing its rows.
      await db.prepare("DELETE FROM outbound_messages WHERE conversation_id=?").bind(conversation).run();
      await db.prepare("DELETE FROM protected_payloads WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM inbound_events WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM identities WHERE user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM conversations WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM usage_ledger WHERE user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM usage_reservation_allocations WHERE reservation_id IN (SELECT reservation_id FROM usage_reservations WHERE user_id=?)").bind(owner).run();
      await db.prepare("DELETE FROM usage_reservations WHERE user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM usage_periods WHERE user_id=?").bind(owner).run();
      await db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=0,actual_cost_micro_zar=0").run();
      await db.prepare("DELETE FROM interpretation_jobs WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM interpretations WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM interpretation_attempts WHERE job_id IN (SELECT job_id FROM interpretation_jobs WHERE owner_user_id=?)").bind(owner).run();
      await db.prepare("DELETE FROM interpretation_handling WHERE owner_user_id=?").bind(owner).run();
      await db.prepare("DELETE FROM core_task_events WHERE task_id IN (SELECT task_id FROM core_tasks WHERE owner_user_id=?)").bind(owner).run();
      await db.prepare("DELETE FROM core_tasks WHERE owner_user_id=?").bind(owner).run();
    }
  }
});

test("real UsageGate releases every reservation after three invalid interpreter attempts and queues no reply",async()=>{
  await assertUsageConfigurationLoaded();
  const fixture=await makeFixture([
    {outcome:"ok",raw:"not JSON"},
    {outcome:"ok",raw:"not JSON"},
    {outcome:"ok",raw:"not JSON"}
  ]);
  try {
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
    const ledger=await db.prepare("SELECT kind FROM usage_ledger WHERE reservation_id=?").bind(reservations.results[0].reservation_id).all();
    assert.deepEqual(ledger.results,[{kind:"RELEASE"}]);
    const windows=await costWindows();
    for(const kind of ["day","month"]) {
      assert.equal(windows[kind].reserved_cost_micro_zar,0);
      assert.equal(windows[kind].actual_cost_micro_zar,0);
    }
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE conversation_id=?").bind(conversation).first()).n,0);
  } finally {
    await db.prepare("DELETE FROM outbound_messages WHERE conversation_id=?").bind(conversation).run();
    await db.prepare("DELETE FROM protected_payloads WHERE owner_user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM inbound_events WHERE owner_user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM identities WHERE user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM conversations WHERE owner_user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM usage_ledger WHERE user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM usage_reservation_allocations WHERE reservation_id IN (SELECT reservation_id FROM usage_reservations WHERE user_id=?)").bind(owner).run();
    await db.prepare("DELETE FROM usage_reservations WHERE user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM usage_periods WHERE user_id=?").bind(owner).run();
    await db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=0,actual_cost_micro_zar=0").run();
    await db.prepare("DELETE FROM interpretation_handling WHERE owner_user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM interpretations WHERE owner_user_id=?").bind(owner).run();
    await db.prepare("DELETE FROM interpretation_attempts WHERE job_id IN (SELECT job_id FROM interpretation_jobs WHERE inbound_event_id=?)").bind(inboundEvent).run();
    await db.prepare("DELETE FROM interpretation_jobs WHERE inbound_event_id=?").bind(inboundEvent).run();
    await db.prepare("DELETE FROM core_task_events WHERE task_id IN (SELECT task_id FROM core_tasks WHERE owner_user_id=?)").bind(owner).run();
    await db.prepare("DELETE FROM core_tasks WHERE owner_user_id=?").bind(owner).run();
  }
});
