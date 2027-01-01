import { test,describe,before,after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync } from "node:fs";
import { delimiter,dirname,join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createD1UsageGate,isUsageSettlementSentinelError } from "../../src/infrastructure/interpretation/d1-usage-gate.js";
import { createD1InterpretationJobRepository } from "../../src/infrastructure/interpretation/job-repository.js";
import { sha256Hex } from "../../src/core/security/canonical-json.js";

describe("UsageGate D1 regression suite",{concurrency:false},()=>{
test("UsageGate sentinel detection accepts only the intentional CHECK failure",()=>{
  assert.equal(isUsageSettlementSentinelError(new Error("CHECK constraint failed: x = 0")),true);
  assert.equal(isUsageSettlementSentinelError({message:"D1_ERROR",cause:{message:"CHECK constraint failed: x = 0"}}),true);
  assert.equal(isUsageSettlementSentinelError({message:"D1_ERROR",cause:"CHECK constraint failed: x = 0"}),true);
  assert.equal(isUsageSettlementSentinelError(new Error("CHECK constraint failed: y = 0")),false);
  assert.equal(isUsageSettlementSentinelError(new Error("network unavailable")),false);
});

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
let wrangler;
const root=resolve(new URL("../..",import.meta.url).pathname);
const localDir=join(root,".local");
mkdirSync(localDir,{recursive:true});
const persistPath=mkdtempSync(join(localDir,"d1-usage-"));
const configPath=join(root,"wrangler.jsonc");
let proxy,db,clockValue="2026-12-26T21:00:00.000Z";
let id=0,auditSeq=0;
const ids={next:()=> "usage-test-"+(++id)};
const clock={now:()=>clockValue};
const now=()=>clockValue;
const auditHash="a".repeat(64);

// Split SQL only on semicolons outside single-quoted string literals.
// Doubled single quotes inside a SQL string are treated as escaped quotes.
function splitSqlStatements(sql) {
  const statements=[];
  let start=0,inString=false;
  for(let i=0;i<sql.length;i++) {
    if(sql[i]==="'") {
      if(inString && sql[i+1]==="'") { i++; continue; }
      inString=!inString;
    } else if(sql[i]===";" && !inString) {
      const statement=sql.slice(start,i).trim();
      if(statement) statements.push(statement);
      start=i+1;
    }
  }
  const tail=sql.slice(start).trim();
  if(tail) statements.push(tail);
  if(inString) throw new Error("Unterminated SQL string literal");
  return statements;
}

before(async()=>{
  wrangler=await import(pathToFileURL(findWrangler()).href);
  execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",persistPath],
    {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
  proxy=await wrangler.getPlatformProxy({configPath,persist:{path:join(persistPath,"v3")},remoteBindings:false});
  db=proxy.env.DB;
});
after(async()=>{
  await proxy?.dispose?.();
  rmSync(persistPath,{recursive:true,force:true});
});

async function seedOwner(owner) {
  await db.prepare("INSERT OR IGNORE INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(owner,"lookup-"+owner,"key-1",now(),now()).run();
  await db.prepare("INSERT OR IGNORE INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind("conversation-"+owner,owner,now(),now()).run();
}
async function seedJob(owner,jobId) {
  await seedOwner(owner);
  const eventId="event-"+jobId;
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,
     payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,NULL,?,?, 'RECEIVED_PENDING_INTERPRETATION')`)
    .bind(eventId,"provider-"+jobId,owner,"conversation-"+owner,1798405200,now()).run();
  await db.prepare(`INSERT INTO interpretation_jobs
    (job_id,inbound_event_id,owner_user_id,status,created_at,updated_at)
    VALUES(?,?,?,'PENDING',?,?)`).bind(jobId,eventId,owner,now(),now()).run();
}
async function seedCostConfig({limits=true,bounds=true,effectiveFrom="2026-12-26T00:00:00.000Z"}={}) {
  clockValue="2026-12-26T21:00:00.000Z";
  // This suite shares one local D1 database. Retire prior running jobs and held
  // reservations before zeroing global counters so recovery/sweeping cannot process
  // old fixtures against the next test's freshly seeded state.
  await db.batch([
    db.prepare("UPDATE interpretation_jobs SET status='PENDING',lease_expires_at=NULL,fencing_token=NULL,current_reservation_id=NULL WHERE status='RUNNING'"),
    db.prepare("UPDATE usage_reservations SET status='RELEASED',updated_at=? WHERE status='HELD'").bind(clockValue),
    db.prepare("UPDATE usage_reservation_allocations SET status='RELEASED' WHERE status='HELD'"),
    db.prepare("UPDATE usage_periods SET reserved_milli=0"),
    db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=0,actual_cost_micro_zar=0")
  ]);
  if(bounds) {
    const roles=["primary","primary_retry","fallback"];
    for(const role of roles) await db.prepare(`INSERT OR IGNORE INTO operation_cost_bounds
      (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
       output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
      VALUES('interpretation_text',?,21008,2000,1,1,1,'ZAR',?)`)
      .bind(role,effectiveFrom).run();
  }
  if(limits) await db.batch([
    db.prepare("INSERT OR IGNORE INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('day',1000000,'ZAR',?)").bind(effectiveFrom),
    db.prepare("INSERT OR IGNORE INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('month',5000000,'ZAR',?)").bind(effectiveFrom)
  ]);
  await db.prepare(`INSERT INTO config_audit(audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
    VALUES('usage-test-config-'||?,'test','test_config',NULL,?,'D1 usage gate fixture','2026-12-26T00:00:00.000Z')`)
    .bind(String(++auditSeq),auditHash).run();
}
function gate() { return createD1UsageGate({db,clock,idGenerator:ids}); }
async function reserve(owner,jobId,usageGate=gate()) {
  return usageGate.reserve({jobId,generation:0,ownerUserId:owner,idempotencyKey:"interp:"+jobId+":0"});
}
async function claim(jobId,reservationId,lease="2026-12-26T21:02:00.000Z") {
  await db.prepare(`UPDATE interpretation_jobs SET status='RUNNING',lease_expires_at=?,
    fencing_token=?,current_reservation_id=?,updated_at=? WHERE job_id=? AND status='PENDING'`)
    .bind(lease,"fence-"+jobId,reservationId,now(),jobId).run();
}
async function finish(jobId) {
  await db.prepare(`UPDATE interpretation_jobs SET status='DONE',lease_expires_at=NULL,
    fencing_token=NULL,updated_at=? WHERE job_id=? AND status='RUNNING'`).bind(now(),jobId).run();
}
async function snapshot(owner) {
  return db.prepare("SELECT included_milli,used_milli,reserved_milli FROM usage_periods WHERE user_id=?")
    .bind(owner).first();
}
async function costWindow() {
  const date=new Date(clockValue);
  const day=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())).toISOString();
  return db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start=?").bind(day).first();
}

test("migration seed configuration audit hashes match canonical table rows",async()=>{
  const cases=[
    {auditId:"migration-policy",table:"usage_policies",row:await db.prepare(
      "SELECT policy_id,code FROM usage_policies WHERE policy_id='fair-use'").first()},
    {auditId:"migration-policy-version",table:"usage_policy_versions",row:await db.prepare(
      "SELECT policy_version_id,policy_id,effective_from,included_milli,period_utc_offset_minutes,created_at FROM usage_policy_versions WHERE policy_version_id='fair-use-v1'").first()},
    {auditId:"migration-warning-80",table:"usage_policy_warnings",row:await db.prepare(
      "SELECT policy_version_id,threshold_pct FROM usage_policy_warnings WHERE policy_version_id='fair-use-v1' AND threshold_pct=80").first()},
    {auditId:"migration-warning-100",table:"usage_policy_warnings",row:await db.prepare(
      "SELECT policy_version_id,threshold_pct FROM usage_policy_warnings WHERE policy_version_id='fair-use-v1' AND threshold_pct=100").first()},
    {auditId:"migration-weight-text",table:"operation_weights",row:await db.prepare(
      "SELECT op_type,weight_milli,effective_from FROM operation_weights WHERE op_type='interpretation_text'").first()},
    {auditId:"migration-weight-local",table:"operation_weights",row:await db.prepare(
      "SELECT op_type,weight_milli,effective_from FROM operation_weights WHERE op_type='local_result'").first()}
  ];
  for(const item of cases){
    assert.ok(item.row,item.auditId+" seeded row exists");
    const audit=await db.prepare("SELECT table_name,after_hash FROM config_audit WHERE audit_id=?").bind(item.auditId).first();
    assert.equal(audit.table_name,item.table);
    assert.equal(audit.after_hash,await sha256Hex({table:item.table,row:{...item.row}}),item.auditId+" canonical hash");
  }
});

test("missing cost bounds or platform limits deny before any usage reservation",async()=>{
  await seedJob("missing-config-owner","missing-config-job");
  const result=await reserve("missing-config-owner","missing-config-job");
  assert.equal(result.allowed,false);
  assert.equal(result.reason,"COST_BOUND_UNAVAILABLE");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations").first()).n,0);
  for(const role of ["primary","primary_retry"]) await db.prepare(`INSERT INTO operation_cost_bounds
    (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
     output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
    VALUES('interpretation_text',?,21008,2000,1,1,1,'ZAR','2026-12-26T00:00:00.000Z')`).bind(role).run();
  await db.batch([
    db.prepare("INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('day',1000000,'ZAR','2026-12-26T00:00:00.000Z')"),
    db.prepare("INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('month',5000000,'ZAR','2026-12-26T00:00:00.000Z')")
  ]);
  await seedJob("missing-role-owner","missing-role-job");
  const missingRole=await reserve("missing-role-owner","missing-role-job");
  assert.equal(missingRole.allowed,false);
  assert.equal(missingRole.reason,"COST_BOUND_UNAVAILABLE");
});

test("a 1,999-token active output bound is rejected before reservation",async()=>{
  // Append-only cost-bound rows must be tested in a private D1 database.
  // The shared suite database is also used by reviewed 27 December SQL tests.
  const sharedDb=db;
  const sharedClock=clockValue;
  const isolatedPersistPath=mkdtempSync(join(localDir,"d1-undersized-bound-"));
  let isolatedProxy;
  try {
    execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",isolatedPersistPath],
      {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
    isolatedProxy=await wrangler.getPlatformProxy({configPath,persist:{path:join(isolatedPersistPath,"v3")},remoteBindings:false});
    db=isolatedProxy.env.DB;

    await seedCostConfig({effectiveFrom:"2026-12-26T00:00:00.000Z"});
    clockValue="2026-12-27T01:00:00.000Z";
    await db.prepare(`INSERT INTO operation_cost_bounds
      (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
       output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
      VALUES('interpretation_text','primary',21008,1999,1,1,1,'ZAR','2026-12-27T00:00:00.000Z')`).run();
    await seedJob("undersized-bound-owner","undersized-bound-job");
    const result=await reserve("undersized-bound-owner","undersized-bound-job");
    assert.equal(result.allowed,false);
    assert.equal(result.reason,"COST_BOUND_INVALID");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id='undersized-bound-job'").first()).n,0,
      "invalid output bound must be rejected before creating a reservation");
  } finally {
    db=sharedDb;
    clockValue=sharedClock;
    await isolatedProxy?.dispose?.();
    rmSync(isolatedPersistPath,{recursive:true,force:true});
  }
});

test("reserve snapshots all three role bounds and commit settles only the recorded attempt",async()=>{
  await seedCostConfig();
  await seedJob("commit-owner","commit-job");
  const usage=gate(),result=await reserve("commit-owner","commit-job",usage);
  assert.equal(result.allowed,true);
  assert.equal(result.estCostMicroZar,3);
  assert.equal(result.estPrimaryMicroZar,1);
  assert.equal(result.estRetryMicroZar,1);
  assert.equal(result.estFallbackMicroZar,1);
  assert.equal((await snapshot("commit-owner")).reserved_milli,1000);
  await claim("commit-job",result.reservationId);
  await db.prepare(`INSERT INTO interpretation_attempts
    (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,
     outcome,reason_code,attempted_at)
    VALUES('commit-attempt','commit-job',1,?,'primary','model-a','v2',?,'valid',NULL,?)`)
    .bind("fence-commit-job","b".repeat(64),now()).run();
  await finish("commit-job");
  const settled=await db.batch(usage.prepareCommit(result,"interpretation_text"));
  assert.equal(settled.length,6);
  assert.ok(settled.every(item=>Number(item.meta?.changes??item.changes??0)===1));
  const period=await snapshot("commit-owner");
  assert.equal(period.used_milli,1000);
  assert.equal(period.reserved_milli,0);
  const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(reservation.status,"COMMITTED");
  const ledger=await db.prepare("SELECT kind,units_milli,cost_micro_zar FROM usage_ledger WHERE reservation_id=? AND kind='COMMIT'")
    .bind(result.reservationId).first();
  assert.deepEqual(ledger,{kind:"COMMIT",units_milli:1000,cost_micro_zar:1});
  const windows=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(windows.reserved_cost_micro_zar,0);
  assert.equal(windows.actual_cost_micro_zar,1);
  const repeated=await db.batch(usage.prepareCommit(result,"interpretation_text"));
  assert.ok(repeated.every(item=>Number(item.meta?.changes??item.changes??0)===0));
});

test("local_result releases reserved interpretation units and cost with a zero-unit ledger entry",async()=>{
  await seedCostConfig();
  await seedJob("local-owner","local-job");
  const usage=gate(),result=await reserve("local-owner","local-job",usage);
  assert.equal(result.allowed,true);
  await claim("local-job",result.reservationId);
  await finish("local-job");
  const settled=await db.batch(usage.prepareCommit(result,"local_result"));
  assert.ok(settled.every(item=>Number(item.meta?.changes??item.changes??0)===1));
  const period=await snapshot("local-owner");
  assert.equal(period.used_milli,0);
  assert.equal(period.reserved_milli,0);
  const ledger=await db.prepare("SELECT units_milli,cost_micro_zar FROM usage_ledger WHERE reservation_id=? AND kind='COMMIT'")
    .bind(result.reservationId).first();
  assert.deepEqual(ledger,{units_milli:0,cost_micro_zar:0});
});

test("real D1 completion rolls back at every statement boundary and commits job plus UsageGate together",async()=>{
  const boundaries=[
    {name:"job completion",table:"interpretation_jobs",event:"UPDATE",when:job=>`NEW.job_id='${job}' AND NEW.status='DONE'`},
    {name:"sealed result payload",table:"protected_payloads",event:"INSERT",when:(_,payload)=>`NEW.payload_id='${payload}'`},
    {name:"interpretation insert",table:"interpretations",event:"INSERT",when:(_,__,interpretation)=>`NEW.interpretation_id='${interpretation}'`},
    {name:"usage period counter",table:"usage_periods",event:"UPDATE",when:(_,__,___,period)=>`OLD.period_id='${period}'`},
    {name:"UTC day cost counter",table:"platform_cost_windows",event:"UPDATE",when:()=>`OLD.kind='day'`},
    {name:"UTC month cost counter",table:"platform_cost_windows",event:"UPDATE",when:()=>`OLD.kind='month'`},
    {name:"usage commit ledger",table:"usage_ledger",event:"INSERT",when:(_,__,___,____,reservation)=>`NEW.idempotency_key='commit:${reservation}'`},
    {name:"reservation status",table:"usage_reservations",event:"UPDATE",when:(_,__,___,____,reservation)=>`OLD.reservation_id='${reservation}' AND NEW.status='COMMITTED'`},
    {name:"allocation status",table:"usage_reservation_allocations",event:"UPDATE",when:(_,__,___,____,reservation)=>`OLD.reservation_id='${reservation}' AND NEW.status='COMMITTED'`}
  ];
  for(let index=0;index<boundaries.length;index++){
    await seedCostConfig();
    const owner="atomic-usage-owner-"+index,jobId="atomic-usage-job-"+index;
    await seedJob(owner,jobId);
    const usage=gate(),reservation=await reserve(owner,jobId,usage);
    assert.equal(reservation.allowed,true);
    await claim(jobId,reservation.reservationId);
    const job=await db.prepare("SELECT job_id,owner_user_id,fencing_token FROM interpretation_jobs WHERE job_id=?").bind(jobId).first();
    await db.prepare(`INSERT INTO interpretation_attempts
      (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,
       outcome,reason_code,attempted_at)
      VALUES(?,?,1,?,'primary','model-primary','v1',?,'valid',NULL,?)`)
      .bind("atomic-usage-attempt-"+index,jobId,job.fencing_token,"d".repeat(64),now()).run();
    const payloadId="atomic-usage-payload-"+index;
    const interpretationId="atomic-usage-interpretation-"+index;
    const payload={payloadId,ownerUserId:owner,keyId:"seal-1",algorithm:"AES-256-GCM",
      nonceB64:"bm9uY2U=",ciphertextB64:"Y2lwaGVydGV4dA==",authTagB64:"YXV0aFRhZw=="};
    const result={kind:"informational",confidence:"high"};
    const repository=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
    const item=boundaries[index],trigger="force_usage_completion_boundary_"+index;
    const condition=item.when(jobId,payloadId,interpretationId,reservation.periodId,reservation.reservationId);
    await db.prepare(`CREATE TRIGGER ${trigger} BEFORE ${item.event} ON ${item.table}
      WHEN ${condition}
      BEGIN SELECT RAISE(ABORT,'forced usage completion boundary'); END`).run();
    await assert.rejects(repository.complete({
      job,interpretationId,payload,result,reservation,gate:usage,operationType:"interpretation_text"
    }),/forced usage completion boundary/,item.name);
    await db.prepare(`DROP TRIGGER ${trigger}`).run();

    const jobAfter=await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(jobId).first();
    const reservationAfter=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(reservation.reservationId).first();
    const allocationAfter=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservation.reservationId).first();
    const periodAfter=await db.prepare("SELECT used_milli,reserved_milli FROM usage_periods WHERE period_id=?").bind(reservation.periodId).first();
    const costsAfter=await costWindow();
    assert.equal(jobAfter.status,"RUNNING",item.name+" job rollback");
    assert.equal(reservationAfter.status,"HELD",item.name+" reservation rollback");
    assert.equal(allocationAfter.status,"HELD",item.name+" allocation rollback");
    assert.equal(periodAfter.used_milli,0,item.name+" usage rollback");
    assert.equal(periodAfter.reserved_milli,1000,item.name+" reserved usage rollback");
    assert.equal(costsAfter.reserved_cost_micro_zar,3,item.name+" reserved cost rollback");
    assert.equal(costsAfter.actual_cost_micro_zar,0,item.name+" actual cost rollback");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE payload_id=?").bind(payloadId).first()).n,0,item.name+" payload rollback");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretations WHERE interpretation_id=?").bind(interpretationId).first()).n,0,item.name+" interpretation rollback");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COMMIT'").bind(reservation.reservationId).first()).n,0,item.name+" ledger rollback");

    assert.equal((await repository.complete({
      job,interpretationId,payload,result,reservation,gate:usage,operationType:"interpretation_text"
    })).status,"done",item.name+" retry");
    const repeatedCommit=await db.batch(usage.prepareCommit(reservation,"interpretation_text"));
    assert.ok(repeatedCommit.every(item=>Number(item.meta?.changes??item.changes??0)===0),item.name+" repeated commit is a no-op");
    const finalJob=await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(jobId).first();
    const finalReservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(reservation.reservationId).first();
    const finalAllocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservation.reservationId).first();
    const finalPeriod=await db.prepare("SELECT used_milli,reserved_milli FROM usage_periods WHERE period_id=?").bind(reservation.periodId).first();
    const finalCosts=await costWindow();
    assert.equal(finalJob.status,"DONE");
    assert.equal(finalReservation.status,"COMMITTED");
    assert.equal(finalAllocation.status,"COMMITTED");
    assert.equal(finalPeriod.used_milli,1000);
    assert.equal(finalPeriod.reserved_milli,0);
    assert.equal(finalCosts.reserved_cost_micro_zar,0);
    assert.equal(finalCosts.actual_cost_micro_zar,1);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COMMIT'").bind(reservation.reservationId).first()).n,1);
  }
});

test("never-claimed reservation is safely released exactly once",async()=>{
  await seedCostConfig();
  await seedJob("safe-owner","safe-job");
  const usage=gate(),result=await reserve("safe-owner","safe-job",usage);
  assert.equal(result.allowed,true);
  const first=await db.batch(usage.prepareRelease(result));
  assert.equal(first.filter(item=>Number(item.meta?.changes??item.changes??0)===1).length,6);
  const period=await snapshot("safe-owner");
  assert.equal(period.reserved_milli,0);
  const row=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(row.status,"RELEASED");
  const second=await db.batch(usage.prepareRelease(result));
  assert.equal(second.filter(item=>Number(item.meta?.changes??item.changes??0)===1).length,0);
});

test("expired claimed reservation becomes UNCERTAIN and retains full cost until upper-bound settlement",async()=>{
  await seedCostConfig();
  await seedJob("uncertain-owner","uncertain-job");
  const usage=gate(),result=await reserve("uncertain-owner","uncertain-job",usage);
  await claim("uncertain-job",result.reservationId,"2026-12-26T20:59:00.000Z");
  const released=await db.batch(usage.prepareRelease(result));
  assert.equal(released.filter(item=>Number(item.meta?.changes??item.changes??0)===1).length,6);
  const row=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(row.status,"UNCERTAIN");
  assert.equal((await snapshot("uncertain-owner")).reserved_milli,0);
  const before=await db.prepare("SELECT reserved_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(before.reserved_cost_micro_zar,3);
  await db.prepare("UPDATE usage_reservations SET updated_at='2026-12-25T20:00:00.000Z' WHERE reservation_id=?")
    .bind(result.reservationId).run();
  const swept=await usage.sweep();
  assert.equal(swept.settled,1);
  const after=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(after.reserved_cost_micro_zar,0);
  assert.equal(after.actual_cost_micro_zar,3);
  const settled=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(settled.status,"UNCERTAIN_SETTLED");
  const repeated=await usage.sweep();
  assert.equal(repeated.settled,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COST_SETTLED_UPPER_BOUND'")
    .bind(result.reservationId).first()).n,1);
  const final=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(final.reserved_cost_micro_zar,0);
  assert.equal(final.actual_cost_micro_zar,3);
});

test("concurrent reservations enforce the 150-interpretation monthly allowance",async()=>{
  await seedCostConfig();
  const owner="concurrency-owner";
  await seedOwner(owner);
  const jobs=Array.from({length:200},(_,i)=>"concurrent-job-"+i);
  for(const job of jobs) await seedJob(owner,job);
  const usage=gate();
  const results=await Promise.all(jobs.map(job=>reserve(owner,job,usage)));
  assert.equal(results.filter(result=>result.allowed).length,150);
  assert.equal((await snapshot(owner)).reserved_milli,150000);
  await seedJob(owner,"concurrent-overflow");
  const overflow=await reserve(owner,"concurrent-overflow",usage);
  assert.equal(overflow.allowed,false);
  assert.equal(overflow.reason,"ALLOWANCE_EXHAUSTED");
});

test("same idempotency key concurrently returns one held reservation",async()=>{
  await seedCostConfig();
  await seedJob("idempotent-owner","idempotent-job");
  const usage=gate();
  const args={jobId:"idempotent-job",generation:0,ownerUserId:"idempotent-owner",idempotencyKey:"interp:idempotent-job:0"};
  const [a,b]=await Promise.all([usage.reserve(args),usage.reserve(args)]);
  assert.equal(a.allowed,true);
  assert.equal(b.allowed,true);
  assert.equal(a.reservationId,b.reservationId);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id='idempotent-job'").first()).n,1);
});


test("FAILED_FINAL with recorded attempts settles only known provider cost",async()=>{
  await seedCostConfig();
  await seedJob("known-owner","known-job");
  const usage=gate(),result=await reserve("known-owner","known-job",usage);
  await claim("known-job",result.reservationId);
  await db.prepare(`INSERT INTO interpretation_attempts
    (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,
     outcome,reason_code,attempted_at)
    VALUES('known-attempt','known-job',1,?,'primary','model-a','v2',?,'timeout','PROVIDER_TIMEOUT',?)`)
    .bind("fence-known-job","c".repeat(64),now()).run();
  await db.prepare(`UPDATE interpretation_jobs SET status='FAILED_FINAL',lease_expires_at=NULL,
    fencing_token=NULL,updated_at=? WHERE job_id='known-job'`).bind(now()).run();
  const results=await db.batch(usage.prepareRelease(result));
  assert.equal(results.filter(item=>Number(item.meta?.changes??item.changes??0)===1).length,6);
  const win=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(win.reserved_cost_micro_zar,0);
  assert.equal(win.actual_cost_micro_zar,1);
  const ledger=await db.prepare("SELECT kind,cost_micro_zar FROM usage_ledger WHERE reservation_id=? AND kind='RELEASE'")
    .bind(result.reservationId).first();
  assert.equal(ledger.cost_micro_zar,1);
});

test("later job generation keeps provider cost UNCERTAIN until reviewed reconciliation",async()=>{
  await seedCostConfig();
  await seedJob("generation-owner","generation-job");
  const usage=gate(),result=await reserve("generation-owner","generation-job",usage);
  await db.prepare(`UPDATE interpretation_jobs SET generation=1,status='PENDING',
    current_reservation_id=NULL,lease_expires_at=NULL,fencing_token=NULL,updated_at=? WHERE job_id='generation-job'`)
    .bind(now()).run();
  const released=await db.batch(usage.prepareRelease(result));
  assert.equal(released.filter(item=>Number(item.meta?.changes??item.changes??0)===1).length,6);
  const row=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(row.status,"UNCERTAIN");
  const held=await db.prepare("SELECT reserved_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(held.reserved_cost_micro_zar,3);
  await db.prepare(`INSERT INTO usage_cost_reconciliations
    (reservation_id,reconciled_actual_micro_zar,evidence_note,actor,created_at)
    VALUES(?,2,'Reviewed provider billing evidence','reviewer',?)`).bind(result.reservationId,now()).run();
  const swept=await usage.sweep();
  assert.equal(swept.reconciled,1);
  const settled=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(settled.status,"UNCERTAIN_SETTLED");
  const costs=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(costs.reserved_cost_micro_zar,0);
  assert.equal(costs.actual_cost_micro_zar,2);
  const repeated=await usage.sweep();
  assert.equal(repeated.reconciled,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COST_RECONCILED'")
    .bind(result.reservationId).first()).n,1);
  const final=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day'").first();
  assert.equal(final.reserved_cost_micro_zar,0);
  assert.equal(final.actual_cost_micro_zar,2);
});

test("reconciliation cannot exceed the reservation upper bound",async()=>{
  await seedCostConfig();
  await seedJob("reconcile-bound-owner","reconcile-bound-job");
  const result=await reserve("reconcile-bound-owner","reconcile-bound-job");
  await assert.rejects(db.prepare(`INSERT INTO usage_cost_reconciliations
    (reservation_id,reconciled_actual_micro_zar,evidence_note,actor,created_at)
    VALUES(?,4,'Over upper bound','reviewer',?)`).bind(result.reservationId,now()).run(),/reconciled cost exceeds reserved upper bound/);
});

test("cost bounds below minimum token capacity and platform ceilings deny closed",async()=>{
  await seedCostConfig();
  await seedJob("invalid-bound-owner","invalid-bound-job");
  await db.prepare(`INSERT INTO operation_cost_bounds
    (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
     output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
    VALUES('interpretation_text','primary',21007,400,1,1,1,'ZAR','2026-12-26T21:00:01.000Z')`).run();
  clockValue="2026-12-26T21:01:00.000Z";
  const invalid=await reserve("invalid-bound-owner","invalid-bound-job");
  assert.equal(invalid.allowed,false);
  assert.equal(invalid.reason,"COST_BOUND_INVALID");

});

test("understated cost-bound rows are rejected by the database CHECK",async()=>{
  await assert.rejects(db.prepare(`INSERT INTO operation_cost_bounds
    (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
     output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
    VALUES('invalid_fixture','primary',21008,400,1,1,0,'ZAR','2026-12-26T00:00:00.000Z')`).run(),/CHECK constraint failed/);
});

test("usage configuration cannot be updated or deleted",async()=>{
  await seedCostConfig();
  await assert.rejects(db.prepare("UPDATE operation_weights SET weight_milli=2000 WHERE op_type='interpretation_text'")
    .run(),/usage configuration is immutable/);
  await assert.rejects(db.prepare("DELETE FROM platform_limits WHERE kind='day'").run(),/usage configuration is immutable/);
});


test("platform day and month ceilings deny combined worst-case reservations",async()=>{
  await seedCostConfig();
  clockValue="2026-12-26T21:00:02.000Z";
  for(const role of ["primary","primary_retry","fallback"]) await db.prepare(`INSERT OR IGNORE INTO operation_cost_bounds
    (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
     output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
    VALUES('interpretation_text',?,21008,2000,1,1,1,'ZAR',?)`).bind(role,now()).run();
  clockValue="2026-12-26T21:00:03.000Z";
  await db.batch([
    db.prepare("INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('day',1,'ZAR',?)").bind(now()),
    db.prepare("INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('month',1,'ZAR',?)").bind(now())
  ]);
  clockValue="2026-12-26T21:00:04.000Z";
  await seedJob("platform-ceiling-owner","platform-ceiling-job");
  const result=await reserve("platform-ceiling-owner","platform-ceiling-job");
  assert.equal(result.allowed,false);
  assert.equal(result.reason,"COST_CEILING_REACHED");
});


test("usage warnings enqueue the exact 80 and 100 percent notices once by idempotency key",async()=>{
  await seedCostConfig();
  await seedJob("warning-owner","warning-job");
  const base=gate(),reservation=await reserve("warning-owner","warning-job",base);
  assert.equal(reservation.allowed,true);
  await db.prepare("UPDATE usage_periods SET used_milli=120000,reserved_milli=0 WHERE user_id='warning-owner'").run();
  const queued=new Map(),sealedTexts=[];
  const warningGate=createD1UsageGate({
    db,clock,idGenerator:ids,warningsEnabled:"on",
    payloadSealer:{seal:async value=>{
      sealedTexts.push(JSON.parse(value.plaintext).text);
      return {payloadId:value.payloadId,ownerUserId:value.ownerUserId,purpose:value.purpose,
        keyId:value.keyId,algorithm:"AES-256-GCM",nonceB64:"n",ciphertextB64:"c",authTagB64:"t"};
    }},
    activeSealKeyId:"seal-active",
    outboxRepository:{enqueue:async({message})=>{
      if(queued.has(message.idempotencyKey)) return {queued:false,duplicate:true};
      queued.set(message.idempotencyKey,message);
      return {queued:true};
    }}
  });
  const first=await warningGate.sweep();
  assert.equal(first.warnings,1);
  assert.deepEqual(sealedTexts,["You have used 80% of your free monthly interpretations."]);
  await db.prepare("UPDATE usage_periods SET used_milli=150000 WHERE user_id='warning-owner'").run();
  const second=await warningGate.sweep();
  assert.equal(second.warnings,1);
  assert.equal(queued.size,2);
  assert.deepEqual(sealedTexts.slice(-2),[
    "You have used 80% of your free monthly interpretations.",
    "You have used all of your free monthly interpretations for this month."
  ]);
  await warningGate.sweep();
  assert.equal(queued.size,2);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_warnings_sent WHERE period_id=?")
    .bind(reservation.periodId).first()).n,2);
});


test("stale generation cannot reserve or pass the reservation completion guard",async()=>{
  await seedCostConfig();
  await seedJob("stale-owner","stale-job");
  await db.prepare("UPDATE interpretation_jobs SET generation=1 WHERE job_id='stale-job'").run();
  const usage=gate();
  const denied=await usage.reserve({jobId:"stale-job",generation:0,ownerUserId:"stale-owner",idempotencyKey:"interp:stale-job:0"});
  assert.equal(denied.allowed,false);
  assert.equal(denied.reason,"STALE_GENERATION");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id='stale-job'").first()).n,0);
});

test("an expired lease is not swept while valid and becomes uncertain after expiry",async()=>{
  await seedCostConfig();
  await seedJob("lease-owner","lease-job");
  const usage=gate(),result=await reserve("lease-owner","lease-job",usage);
  assert.equal(result.allowed,true,JSON.stringify(result));
  const reservedBeforeSweep=await costWindow();
  assert.equal(reservedBeforeSweep.reserved_cost_micro_zar,3,"cost must be reserved before lease sweeping");
  await claim("lease-job",result.reservationId,"2026-12-26T21:02:00.000Z");
  clockValue="2026-12-26T21:01:01.000Z";
  await usage.sweep();
  let row=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(row.status,"HELD");
  clockValue="2026-12-26T21:03:00.000Z";
  await usage.sweep();
  row=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(row.status,"UNCERTAIN");
  const windows=await db.prepare("SELECT kind,window_start,reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows ORDER BY kind,window_start").all();
  assert.equal((await costWindow()).reserved_cost_micro_zar,3,JSON.stringify({clockValue,windows:windows.results}));
});

test("expired-job recovery preserves uncertain provider cost through UsageGate SQL window lookup",async()=>{
  await seedCostConfig();
  await seedJob("recovery-owner","recovery-job");
  const usage=gate(),result=await reserve("recovery-owner","recovery-job",usage);
  assert.equal(result.allowed,true);
  await claim("recovery-job",result.reservationId,"2026-12-26T21:02:00.000Z");
  clockValue="2026-12-26T21:03:00.000Z";
  const repository=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await repository.recoverExpiredRunning({gate:usage}),1);
  const job=await db.prepare("SELECT status,generation,current_reservation_id FROM interpretation_jobs WHERE job_id='recovery-job'").first();
  assert.equal(job.status,"PENDING");
  assert.equal(job.generation,1);
  assert.equal(job.current_reservation_id,null);
  const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(result.reservationId).first();
  assert.equal(reservation.status,"UNCERTAIN");
  const allocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?")
    .bind(result.reservationId).first();
  assert.equal(allocation.status,"RELEASED");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id='recovery-job' AND status='HELD'").first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='HOLD_UNCERTAIN'")
    .bind(result.reservationId).first()).n,1);
  assert.equal((await snapshot("recovery-owner")).reserved_milli,0);
  assert.equal((await costWindow()).reserved_cost_micro_zar,3);
  assert.equal(await repository.recoverExpiredRunning({gate:usage}),0);
});

test("a new policy version does not change an already-created monthly period",async()=>{
  await seedCostConfig();
  await seedJob("policy-owner","policy-job-one");
  const usage=gate(),first=await reserve("policy-owner","policy-job-one",usage);
  await db.prepare(`INSERT INTO usage_policy_versions
    (policy_version_id,policy_id,effective_from,included_milli,period_utc_offset_minutes,created_at)
    VALUES('fair-use-v2','fair-use','2026-12-26T21:00:01.000Z',200000,120,'2026-12-26T21:00:01.000Z')`).run();
  await db.batch([
    db.prepare("INSERT INTO usage_policy_warnings(policy_version_id,threshold_pct) VALUES('fair-use-v2',80)"),
    db.prepare("INSERT INTO usage_policy_warnings(policy_version_id,threshold_pct) VALUES('fair-use-v2',100)")
  ]);
  clockValue="2026-12-26T21:00:02.000Z";
  await seedJob("policy-owner","policy-job-two");
  const second=await reserve("policy-owner","policy-job-two",usage);
  assert.equal(second.allowed,true);
  assert.equal(second.periodId,first.periodId);
  const period=await db.prepare("SELECT policy_version_id,included_milli,reserved_milli FROM usage_periods WHERE period_id=?")
    .bind(first.periodId).first();
  assert.equal(period.policy_version_id,"fair-use-v1");
  assert.equal(period.included_milli,150000);
  assert.equal(period.reserved_milli,2000);
});

test("a reservation crossing the SAST month boundary commits to its original period and UTC cost window",async()=>{
  await seedCostConfig({effectiveFrom:"2026-12-31T21:59:29.000Z"});
  await seedJob("boundary-owner","boundary-job");
  clockValue="2026-12-31T21:59:30.000Z";
  const usage=gate(),result=await reserve("boundary-owner","boundary-job",usage);
  assert.equal(result.allowed,true,JSON.stringify(result));
  const periodBefore=await db.prepare("SELECT period_start,period_end FROM usage_periods WHERE period_id=?")
    .bind(result.periodId).first();
  assert.equal(periodBefore.period_start,"2026-11-30T22:00:00.000Z");
  assert.equal(periodBefore.period_end,"2026-12-31T22:00:00.000Z");
  await claim("boundary-job",result.reservationId,"2027-01-01T22:05:00.000Z");
  await db.prepare(`INSERT INTO interpretation_attempts
    (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,
     outcome,reason_code,attempted_at)
    VALUES('boundary-attempt','boundary-job',1,?,'primary','model-a','v2',?,'valid',NULL,'2026-12-31T22:01:00.000Z')`)
    .bind("fence-boundary-job","d".repeat(64)).run();
  clockValue="2026-12-31T22:01:00.000Z";
  await finish("boundary-job");
  const results=await db.batch(usage.prepareCommit(result,"interpretation_text"));
  assert.ok(results.every(item=>Number(item.meta?.changes??item.changes??0)===1));
  const periodAfter=await db.prepare("SELECT period_start,used_milli FROM usage_periods WHERE period_id=?")
    .bind(result.periodId).first();
  assert.equal(periodAfter.period_start,"2026-11-30T22:00:00.000Z");
  assert.equal(periodAfter.used_milli,1000);
  const oldDay=await db.prepare("SELECT actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-31T00:00:00.000Z'").first();
  assert.equal(oldDay.actual_cost_micro_zar,1);
});


test("reviewed live cost SQL and 2,000-token output budget apply on migrated D1 with audited reservations",async()=>{
  clockValue="2026-12-29T01:00:00.000Z";
  const sql=readFileSync(join(root,"sql/live-reviewed/20261227-cost-and-limits.sql"),"utf8")
    .replace(/^--.*$/gm,"");
  const statements=sql.split(";").map(item=>item.trim()).filter(Boolean);
  for(const [index,statement] of statements.entries()) {
    const quoteCount=(statement.match(/'/g)??[]).length;
    assert.equal(quoteCount%2,0,`SQL statement ${index+1} has balanced single quotes`);
  }
  for(const statement of statements) {
    await db.prepare(statement).run();
  }
  const outputBudgetSql=readFileSync(join(root,"sql/live-reviewed/20261229-gemma4-output-budget.sql"),"utf8")
    .replace(/^--.*$/gm,"");
  const outputBudgetStatements=splitSqlStatements(outputBudgetSql);
  for(const [index,statement] of outputBudgetStatements.entries()) {
    const quoteCount=(statement.match(/'/g)??[]).length;
    assert.equal(quoteCount%2,0,"Output-budget SQL statement "+(index+1)+" has balanced single quotes");
    await db.prepare(statement).run();
  }

  const expected=[
    {auditId:"live-cost-bound-primary-20261227",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='primary' AND effective_from='2026-12-27T00:00:00.000Z'").first()},
    {auditId:"live-cost-bound-primary-retry-20261227",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='primary_retry' AND effective_from='2026-12-27T00:00:00.000Z'").first()},
    {auditId:"live-cost-bound-fallback-20261227",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='fallback' AND effective_from='2026-12-27T00:00:00.000Z'").first()},
    {auditId:"live-platform-limit-day-20261227",table:"platform_limits",
      row:await db.prepare("SELECT kind,limit_cost_micro_zar,currency,effective_from FROM platform_limits WHERE kind='day' AND effective_from='2026-12-27T00:00:00.000Z'").first()},
    {auditId:"live-platform-limit-month-20261227",table:"platform_limits",
      row:await db.prepare("SELECT kind,limit_cost_micro_zar,currency,effective_from FROM platform_limits WHERE kind='month' AND effective_from='2026-12-27T00:00:00.000Z'").first()},
    {auditId:"live-gemma4-output-bound-primary-20261229",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='primary' AND effective_from='2026-12-29T00:00:00.000Z'").first()},
    {auditId:"live-gemma4-output-bound-primary-retry-20261229",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='primary_retry' AND effective_from='2026-12-29T00:00:00.000Z'").first()},
    {auditId:"live-gemma4-output-bound-fallback-20261229",table:"operation_cost_bounds",
      row:await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role='fallback' AND effective_from='2026-12-29T00:00:00.000Z'").first()}
  ];
  for(const item of expected) {
    assert.ok(item.row,item.auditId+" row inserted");
    const audit=await db.prepare("SELECT table_name,after_hash FROM config_audit WHERE audit_id=?").bind(item.auditId).first();
    assert.equal(audit.table_name,item.table);
    assert.equal(audit.after_hash,await sha256Hex({table:item.table,row:{...item.row}}),item.auditId+" canonical hash");
  }

  await seedJob("neuron-peg-owner","neuron-peg-job");
  const usage=gate(),reservation=await reserve("neuron-peg-owner","neuron-peg-job",usage);
  assert.equal(reservation.allowed,true);
  assert.equal(reservation.estPrimaryMicroZar,49106);
  assert.equal(reservation.estRetryMicroZar,49106);
  assert.equal(reservation.estFallbackMicroZar,49106);
  assert.equal(reservation.estCostMicroZar,147318);
  await claim("neuron-peg-job",reservation.reservationId);
  const job=await db.prepare("SELECT fencing_token FROM interpretation_jobs WHERE job_id='neuron-peg-job'").first();
  await db.prepare(`INSERT INTO interpretation_attempts
    (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,
     outcome,reason_code,attempted_at)
    VALUES('neuron-peg-attempt','neuron-peg-job',1,?,'primary','@cf/meta/llama-3.3-70b-instruct-fp8-fast','v1',?,'valid',NULL,?)`)
    .bind(job.fencing_token,"e".repeat(64),now()).run();
  await finish("neuron-peg-job");
  const committed=await db.batch(usage.prepareCommit(reservation,"interpretation_text"));
  assert.ok(committed.every(item=>Number(item.meta?.changes??item.changes??0)===1));
  const costs=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-29T00:00:00.000Z'").first();
  assert.equal(costs.reserved_cost_micro_zar,0);
  assert.equal(costs.actual_cost_micro_zar,49106);

  // Boundary: one committed primary attempt (49,106) plus one new
  // reservation (147,318) is 196,424, exactly 1 above the 196,423 ceiling.
  await db.prepare("INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('day',196423,'ZAR','2026-12-29T01:00:01.000Z')").run();
  clockValue="2026-12-29T01:00:02.000Z";
  await seedJob("neuron-peg-overflow-owner","neuron-peg-overflow-job");
  const denied=await reserve("neuron-peg-overflow-owner","neuron-peg-overflow-job",usage);
  assert.equal(denied.allowed,false);
  assert.equal(denied.reason,"COST_CEILING_REACHED");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id='neuron-peg-overflow-job'").first()).n,0);
});


test("20261228 testing limits keep platform ceilings out of the way of Cloudflare Free",async()=>{
  // Use a fresh, test-scoped local D1 database. The shared suite database has
  // append-only configuration/audit triggers, so reviewed rows must not be
  // deleted or replayed there.
  const sharedDb=db;
  const sharedClock=clockValue;
  const isolatedPersistPath=mkdtempSync(join(localDir,"d1-usage-limits-"));
  let isolatedProxy;
  try {
    execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",isolatedPersistPath],
      {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
    isolatedProxy=await wrangler.getPlatformProxy({configPath,persist:{path:join(isolatedPersistPath,"v3")},remoteBindings:false});
    db=isolatedProxy.env.DB;

    // Keep migration-provided policies/weights; skip only synthetic bounds and
    // platform limits so the reviewed SQL below supplies the scenario config.
    await seedCostConfig({limits:false,bounds:false});
    clockValue="2026-12-29T01:00:00.000Z";

    for(const name of ["20261228-testing-limits.sql","20261228-gemma4-cost-bounds.sql","20261229-gemma4-output-budget.sql"]) {
      const sql=readFileSync(join(root,"sql/live-reviewed",name),"utf8").replace(/^--.*$/gm,"");
      for(const statement of splitSqlStatements(sql)) await db.prepare(statement).run();
    }

    // Preserve the complete reviewed platform-limit audit checks.
    for(const kind of ["day","month"]) {
      const row=await db.prepare("SELECT limit_cost_micro_zar,currency,effective_from FROM platform_limits WHERE kind=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1").bind(kind,clockValue).first();
      assert.deepEqual(row,{limit_cost_micro_zar:1000000000000,currency:"ZAR",effective_from:"2026-12-28T00:00:00.000Z"});
      const audit=await db.prepare("SELECT table_name,after_hash,reason FROM config_audit WHERE audit_id=?")
        .bind("live-platform-limit-"+kind+"-testing-20261228").first();
      assert.equal(audit.table_name,"platform_limits");
      assert.match(audit.reason,/Bookkeeping ceiling only/);
      const hash=await sha256Hex({table:"platform_limits",row:{kind,limit_cost_micro_zar:1000000000000,currency:"ZAR",effective_from:"2026-12-28T00:00:00.000Z"}});
      assert.equal(audit.after_hash,hash);
    }

    const expectedBounds=[
      {role:"fallback",date:"2026-12-28T00:00:00.000Z",tokens:400,cost:40379},
      {role:"primary",date:"2026-12-28T00:00:00.000Z",tokens:400,cost:40379},
      {role:"primary_retry",date:"2026-12-28T00:00:00.000Z",tokens:400,cost:40379},
      {role:"fallback",date:"2026-12-29T00:00:00.000Z",tokens:2000,cost:49106},
      {role:"primary",date:"2026-12-29T00:00:00.000Z",tokens:2000,cost:49106},
      {role:"primary_retry",date:"2026-12-29T00:00:00.000Z",tokens:2000,cost:49106}
    ];
    for(const expected of expectedBounds) {
      const row=await db.prepare("SELECT max_output_tokens,worst_case_cost_micro_zar FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role=? AND effective_from=?")
        .bind(expected.role,expected.date).first();
      assert.deepEqual(row,{max_output_tokens:expected.tokens,worst_case_cost_micro_zar:expected.cost},expected.role+" "+expected.date+" reviewed cost bound");
    }
    for(const [role,auditId] of [
      ["primary","live-gemma4-output-bound-primary-20261229"],
      ["primary_retry","live-gemma4-output-bound-primary-retry-20261229"],
      ["fallback","live-gemma4-output-bound-fallback-20261229"]
    ]) {
      const row=await db.prepare("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE op_type='interpretation_text' AND model_role=? AND effective_from='2026-12-29T00:00:00.000Z'").bind(role).first();
      const audit=await db.prepare("SELECT table_name,after_hash FROM config_audit WHERE audit_id=?").bind(auditId).first();
      assert.equal(audit.table_name,"operation_cost_bounds");
      assert.equal(audit.after_hash,await sha256Hex({table:"operation_cost_bounds",row:{...row}}),auditId+" canonical hash");
    }

    const historicalBaseline=1541196;
    // Historical platform spend: 4 × 385,299 from the earlier three-role
    // reservation amount. It is independent of the active 29 December
    // reservation and is deliberately not repriced under the new bounds.
    await db.prepare("INSERT INTO platform_cost_windows(kind,window_start) VALUES('day','2026-12-29T00:00:00.000Z'),('month','2026-12-01T00:00:00.000Z')").run();
    await db.prepare("UPDATE platform_cost_windows SET actual_cost_micro_zar=?,reserved_cost_micro_zar=0 WHERE (kind='day' AND window_start='2026-12-29T00:00:00.000Z') OR (kind='month' AND window_start='2026-12-01T00:00:00.000Z')")
      .bind(historicalBaseline).run();

    await seedJob("testing-limits-owner","testing-limits-job");
    const reservation=await reserve("testing-limits-owner","testing-limits-job",gate());
    assert.equal(reservation.allowed,true,JSON.stringify(reservation));
    assert.equal(reservation.estPrimaryMicroZar,49106);
    assert.equal(reservation.estRetryMicroZar,49106);
    assert.equal(reservation.estFallbackMicroZar,49106);
    assert.equal(reservation.estCostMicroZar,147318);
    const day=await db.prepare("SELECT actual_cost_micro_zar,reserved_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-29T00:00:00.000Z'").first();
    assert.equal(day.actual_cost_micro_zar,historicalBaseline);
    assert.equal(day.reserved_cost_micro_zar,147318);
  } finally {
    db=sharedDb;
    clockValue=sharedClock;
    await isolatedProxy?.dispose?.();
    rmSync(isolatedPersistPath,{recursive:true,force:true});
  }
});


// Each isolated regression case gets a fresh local D1 database.
async function withIsolatedUsageD1(run) {
  const sharedDb=db, sharedClock=clockValue, isolatedPersistPath=mkdtempSync(join(localDir,"d1-settlement-"));
  let isolatedProxy;
  try {
    execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",isolatedPersistPath],
      {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
    isolatedProxy=await wrangler.getPlatformProxy({configPath,persist:{path:join(isolatedPersistPath,"v3")},remoteBindings:false});
    db=isolatedProxy.env.DB; clockValue="2026-12-26T21:00:00.000Z";
    return await run();
  } finally {
    db=sharedDb; clockValue=sharedClock;
    await isolatedProxy?.dispose?.(); rmSync(isolatedPersistPath,{recursive:true,force:true});
  }
}
async function assertSettlementStartingState(reservationId) {
  const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(reservationId).first();
  assert.equal(reservation.status,"UNCERTAIN","fixture reservation must start UNCERTAIN");
  for(const [kind,start] of [["day","2026-12-26T00:00:00.000Z"],["month","2026-12-01T00:00:00.000Z"]]) {
    const window=await db.prepare("SELECT reserved_cost_micro_zar FROM platform_cost_windows WHERE kind=? AND window_start=?").bind(kind,start).first();
    assert.equal(window.reserved_cost_micro_zar,3,kind+" window must start with full reservation");
  }
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind IN ('COST_SETTLED_UPPER_BOUND','COST_RECONCILED')")
    .bind(reservationId).first()).n,0,"fixture must have no settlement ledger before sweep");
}

// Settlement atomicity regression coverage. Each case uses a private local D1
// database and never uses remote bindings.
async function seedUncertainSettlementFixture({owner,jobId,reconciliation=false}={}) {
  await seedCostConfig();
  await seedJob(owner,jobId);
  const usage=gate();
  const reservation=await reserve(owner,jobId,usage);
  assert.equal(reservation.allowed,true);
  await claim(jobId,reservation.reservationId);
  clockValue="2026-12-26T21:03:00.000Z";
  const release=await db.batch(usage.prepareRelease(reservation));
  assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(reservation.reservationId).first()).status,"UNCERTAIN");
  if(reconciliation) {
    await db.prepare(`INSERT INTO usage_cost_reconciliations
      (reservation_id,reconciled_actual_micro_zar,evidence_note,actor,created_at)
      VALUES(?,1,'D1 regression fixture','test',?)`).bind(reservation.reservationId,now()).run();
  }
  return {reservation,usage};
}

async function breakSettlementWindow(kind,reservationId) {
  const windowStart=kind==="day"?"2026-12-26T00:00:00.000Z":"2026-12-01T00:00:00.000Z";
  await db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=0
    WHERE kind=? AND window_start=?`).bind(kind,windowStart).run();
  return windowStart;
}

for(const loop of ["upper-bound","reconciliation"]) {
  for(const brokenWindow of ["day","month"]) {
    test(`D1 desired behaviour (expected red before fix): ${loop} settlement rolls back when ${brokenWindow} window changes zero rows`,async()=>withIsolatedUsageD1(async()=>{
      const owner=`desired-${loop}-${brokenWindow}`,jobId=`desired-job-${loop}-${brokenWindow}`;
      const {reservation}=await seedUncertainSettlementFixture({owner,jobId,reconciliation:loop==="reconciliation"});
      await assertSettlementStartingState(reservation.reservationId);
      await breakSettlementWindow(brokenWindow,reservation.reservationId);
      if(loop==="upper-bound") clockValue="2026-12-28T21:04:00.000Z";
      const sweep=await gate().sweep();
      assert.equal(sweep.skipped,1);
      assert.equal(sweep.settle_blocked,1);
      assert.equal(sweep.settle_race_skipped,0);
      const status=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(reservation.reservationId).first();
      const ledgerKind=loop==="upper-bound"?"COST_SETTLED_UPPER_BOUND":"COST_RECONCILED";
      const ledgerCount=(await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind=?")
        .bind(reservation.reservationId,ledgerKind).first()).n;
      const windows={};
      for(const kind of ["day","month"]) {
        const start=kind==="day"?"2026-12-26T00:00:00.000Z":"2026-12-01T00:00:00.000Z";
        windows[kind]=await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind=? AND window_start=?")
          .bind(kind,start).first();
      }
      assert.equal(status.status,"UNCERTAIN","reservation status must roll back (actual: "+status.status+")");
      assert.equal(ledgerCount,0,"settlement ledger must not be written (actual count: "+ledgerCount+")");
      assert.deepEqual(windows.day,{reserved_cost_micro_zar:brokenWindow==="day"?0:3,actual_cost_micro_zar:0},"day window must roll back");
      assert.deepEqual(windows.month,{reserved_cost_micro_zar:brokenWindow==="month"?0:3,actual_cost_micro_zar:0},"month window must roll back");
    }));
  }
}



test("a blocked settlement does not stop a healthy reservation settling in the same sweep",async()=>withIsolatedUsageD1(async()=>{
  const broken=await seedUncertainSettlementFixture({owner:"mixed-broken-owner",jobId:"mixed-broken-job"});
  await assertSettlementStartingState(broken.reservation.reservationId);
  await breakSettlementWindow("day",broken.reservation.reservationId);

  clockValue="2026-12-27T21:00:00.000Z";
  await seedJob("mixed-healthy-owner","mixed-healthy-job");
  const healthyGate=gate();
  const healthy=await reserve("mixed-healthy-owner","mixed-healthy-job",healthyGate);
  assert.equal(healthy.allowed,true);
  await claim("mixed-healthy-job",healthy.reservationId);
  clockValue="2026-12-27T21:03:00.000Z";
  await db.batch(healthyGate.prepareRelease(healthy));
  assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(healthy.reservationId).first()).status,"UNCERTAIN");

  clockValue="2026-12-28T21:04:00.000Z";
  const result=await gate().sweep();
  assert.equal(result.skipped,1,"the broken reservation must be counted as skipped");
  assert.equal(result.settle_blocked,1,"a still-UNCERTAIN reservation is a persistent block");
  assert.equal(result.settle_race_skipped,0,"a broken window is not a harmless race");
  assert.equal(result.settled,1,"the healthy reservation must still settle in the same sweep");
  assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(broken.reservation.reservationId).first()).status,"UNCERTAIN");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COST_SETTLED_UPPER_BOUND'")
    .bind(broken.reservation.reservationId).first()).n,0);
  assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(healthy.reservationId).first()).status,"UNCERTAIN_SETTLED");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COST_SETTLED_UPPER_BOUND'")
    .bind(healthy.reservationId).first()).n,1);
  assert.deepEqual(await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-27T00:00:00.000Z'").first(),
    {reserved_cost_micro_zar:0,actual_cost_micro_zar:3});
}));


test("two overlapping UsageGate sweeps settle once and count the other row as skipped",async()=>withIsolatedUsageD1(async()=>{
  const {reservation}=await seedUncertainSettlementFixture({owner:"settlement-race-owner",jobId:"settlement-race-job"});
  await assertSettlementStartingState(reservation.reservationId);
  clockValue="2026-12-28T21:04:00.000Z";
  let batches=0,releaseBatches;
  const bothBatches=new Promise(resolve=>{releaseBatches=resolve;});
  const baseDb=db;
  const interleavedDb={
    prepare(...args){return baseDb.prepare(...args);},
    async batch(statements){
      if(statements.length===5) {
        batches++;
        if(batches===2) releaseBatches();
        await bothBatches;
      }
      return baseDb.batch(statements);
    }
  };
  const usage=createD1UsageGate({db:interleavedDb,clock,idGenerator:ids});
  const results=await Promise.all([usage.sweep(),usage.sweep()]);
  assert.equal(batches,2,"both sweepers must reach the atomic settlement batch");
  assert.equal(results.reduce((sum,item)=>sum+item.settled,0),1);
  assert.equal(results.reduce((sum,item)=>sum+item.skipped,0),1);
  assert.equal(results.reduce((sum,item)=>sum+item.settle_race_skipped,0),1);
  assert.equal(results.reduce((sum,item)=>sum+item.settle_blocked,0),0);
  assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(reservation.reservationId).first()).status,"UNCERTAIN_SETTLED");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='COST_SETTLED_UPPER_BOUND'")
    .bind(reservation.reservationId).first()).n,1);
}));


test("two overlapping expired-job recoveries release one reservation and advance one generation",async()=>{
  await seedCostConfig();
  await seedJob("recovery-race-owner","recovery-race-job");
  const usage=gate(),result=await reserve("recovery-race-owner","recovery-race-job",usage);
  assert.equal(result.allowed,true);
  await claim("recovery-race-job",result.reservationId,"2026-12-26T21:02:00.000Z");
  clockValue="2026-12-26T21:03:00.000Z";
  let expiredSelects=0,releaseExpiredSelects;
  const bothExpiredSelects=new Promise(resolve=>{releaseExpiredSelects=resolve;});
  const interleavedDb={
    prepare(sql){
      const statement=db.prepare(sql);
      if(!sql.includes("SELECT job_id,fencing_token,current_reservation_id FROM interpretation_jobs")) return statement;
      let bound=statement;
      return {
        bind(...values){bound=bound.bind(...values);return this;},
        async all(){
          const rows=await bound.all();
          expiredSelects++;
          if(expiredSelects===2) releaseExpiredSelects();
          await bothExpiredSelects;
          return rows;
        }
      };
    },
    batch(statements){return db.batch(statements);}
  };
  const repository=createD1InterpretationJobRepository(interleavedDb,{clock,idGenerator:ids});
  const recovered=await Promise.all([
    repository.recoverExpiredRunning({gate:usage}),
    repository.recoverExpiredRunning({gate:usage})
  ]);
  assert.equal(expiredSelects,2,"both sweepers must read the expired job before either recovery batch runs");
  assert.equal(recovered.reduce((sum,value)=>sum+value,0),1);
  const job=await db.prepare("SELECT status,generation,current_reservation_id FROM interpretation_jobs WHERE job_id='recovery-race-job'").first();
  assert.deepEqual(job,{status:"PENDING",generation:1,current_reservation_id:null});
  const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
    .bind(result.reservationId).first();
  assert.equal(reservation.status,"UNCERTAIN");
  const allocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?")
    .bind(result.reservationId).first();
  assert.equal(allocation.status,"RELEASED");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations WHERE job_id=? AND status='HELD'")
    .bind("recovery-race-job").first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='HOLD_UNCERTAIN'")
    .bind(result.reservationId).first()).n,1);
  assert.equal(await repository.recoverExpiredRunning({gate:usage}),0);
  const finalJob=await db.prepare("SELECT generation,status FROM interpretation_jobs WHERE job_id='recovery-race-job'").first();
  assert.deepEqual(finalJob,{generation:1,status:"PENDING"});
});


test("stale recovery cannot reset a job after another worker reclaims it with a new reservation",async()=>withIsolatedUsageD1(async()=>{
  await seedCostConfig();
  await seedJob("reclaim-owner","reclaim-job");

  // Prove this private fixture selected the intended immutable limits at 21:03,
  // with no inherited actual or reserved cost in either platform window.
  const headroom=await db.prepare(`SELECT
    (SELECT limit_cost_micro_zar FROM platform_limits WHERE kind='day' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1) AS day_limit,
    (SELECT limit_cost_micro_zar FROM platform_limits WHERE kind='month' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1) AS month_limit,
    COALESCE((SELECT actual_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-26T00:00:00.000Z'),0) AS day_actual,
    COALESCE((SELECT reserved_cost_micro_zar FROM platform_cost_windows WHERE kind='day' AND window_start='2026-12-26T00:00:00.000Z'),0) AS day_reserved,
    COALESCE((SELECT actual_cost_micro_zar FROM platform_cost_windows WHERE kind='month' AND window_start='2026-12-01T00:00:00.000Z'),0) AS month_actual,
    COALESCE((SELECT reserved_cost_micro_zar FROM platform_cost_windows WHERE kind='month' AND window_start='2026-12-01T00:00:00.000Z'),0) AS month_reserved
  `).bind("2026-12-26T21:03:00.000Z","2026-12-26T21:03:00.000Z").first();
  assert.deepEqual(headroom,{
    day_limit:1000000,month_limit:5000000,
    day_actual:0,day_reserved:0,month_actual:0,month_reserved:0
  },"private re-claim fixture must start with the seeded platform limits and empty cost windows");

  const usage=gate(),oldReservation=await reserve("reclaim-owner","reclaim-job",usage);
  assert.equal(oldReservation.allowed,true,"initial reservation denied: "+oldReservation.reason);
  assert.equal(oldReservation.estCostMicroZar,3);
  await claim("reclaim-job",oldReservation.reservationId,"2026-12-26T21:02:00.000Z");
  const staleSnapshot=await db.prepare("SELECT fencing_token,current_reservation_id FROM interpretation_jobs WHERE job_id='reclaim-job'").first();
  assert.equal(staleSnapshot.fencing_token,"fence-reclaim-job");
  assert.equal(staleSnapshot.current_reservation_id,oldReservation.reservationId);
  clockValue="2026-12-26T21:03:00.000Z";

  let replacementReservation=null,interleaved=false;
  let beforeStale=null,ledgerBeforeStale=null;
  const interleavingDb={
    prepare(...args){return db.prepare(...args);},
    async batch(statements){
      if(!interleaved){
        interleaved=true;
        const competingRepository=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
        assert.equal(await competingRepository.recoverExpiredRunning({gate:usage}),1);
        const oldRow=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
        const oldAllocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
        assert.equal(oldRow.status,"UNCERTAIN");
        assert.equal(oldAllocation.status,"RELEASED");
        assert.deepEqual(await db.prepare("SELECT status,generation FROM interpretation_jobs WHERE job_id='reclaim-job'").first(),
          {status:"PENDING",generation:1});
        assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='HOLD_UNCERTAIN'")
          .bind(oldReservation.reservationId).first()).n,1,"competing recovery must write exactly one HOLD_UNCERTAIN row");
        assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='RELEASE'")
          .bind(oldReservation.reservationId).first()).n,0,"uncertain old reservation must not be recorded as safely released");

        replacementReservation=await usage.reserve({
          jobId:"reclaim-job",generation:1,ownerUserId:"reclaim-owner",idempotencyKey:"interp:reclaim-job:1"
        });
        assert.equal(replacementReservation.allowed,true,"replacement reservation denied: "+replacementReservation.reason);
        assert.equal(replacementReservation.estCostMicroZar,3);
        const claimed=await db.prepare(`UPDATE interpretation_jobs SET status='RUNNING',lease_expires_at=?,
          fencing_token='new-worker-fence',current_reservation_id=?,updated_at=?
          WHERE job_id='reclaim-job' AND status='PENDING' AND generation=1`)
          .bind("2026-12-26T21:05:00.000Z",replacementReservation.reservationId,clockValue).run();
        assert.equal(Number(claimed.meta?.changes??claimed.changes??0),1);

        const oldNow=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
        const oldAllocationNow=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
        const newNow=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(replacementReservation.reservationId).first();
        const newAllocationNow=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(replacementReservation.reservationId).first();
        assert.equal(oldNow.status,"UNCERTAIN");
        assert.equal(oldAllocationNow.status,"RELEASED");
        assert.equal(newNow.status,"HELD");
        assert.equal(newAllocationNow.status,"HELD");
        beforeStale=await db.prepare("SELECT kind,reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows ORDER BY kind").all();
        assert.deepEqual(beforeStale.results,[
          {kind:"day",reserved_cost_micro_zar:6,actual_cost_micro_zar:0},
          {kind:"month",reserved_cost_micro_zar:6,actual_cost_micro_zar:0}
        ],"both windows must retain the old UNCERTAIN hold plus the new HELD reservation");
        ledgerBeforeStale=await db.prepare(`SELECT reservation_id,kind,COUNT(*) AS n FROM usage_ledger
          WHERE reservation_id IN (?,?) GROUP BY reservation_id,kind ORDER BY reservation_id,kind`)
          .bind(oldReservation.reservationId,replacementReservation.reservationId).all();
      }
      return db.batch(statements);
    }
  };

  const repository=createD1InterpretationJobRepository(interleavingDb,{clock,idGenerator:ids});
  assert.equal(await repository.recoverExpiredRunning({gate:usage}),0,"stale recovery must not alter the replacement worker's claim");
  assert.ok(beforeStale && ledgerBeforeStale,"interleaving must capture state immediately before the stale batch");
  assert.deepEqual(await db.prepare("SELECT status,generation,current_reservation_id,fencing_token FROM interpretation_jobs WHERE job_id='reclaim-job'").first(),
    {status:"RUNNING",generation:1,current_reservation_id:replacementReservation.reservationId,fencing_token:"new-worker-fence"});

  const oldRow=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
  const oldAllocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(oldReservation.reservationId).first();
  assert.equal(oldRow.status,"UNCERTAIN");
  assert.equal(oldAllocation.status,"RELEASED");
  const newRow=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?").bind(replacementReservation.reservationId).first();
  const newAllocation=await db.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(replacementReservation.reservationId).first();
  assert.equal(newRow.status,"HELD");
  assert.equal(newAllocation.status,"HELD");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='HOLD_UNCERTAIN'")
    .bind(oldReservation.reservationId).first()).n,1,"old reservation must have exactly one HOLD_UNCERTAIN ledger row");
  for(const reservationId of [oldReservation.reservationId,replacementReservation.reservationId]) {
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind='RELEASE'")
      .bind(reservationId).first()).n,0,"no RELEASE ledger row may be added for either reservation");
  }
  const windowsAfterStale=await db.prepare("SELECT kind,reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows ORDER BY kind").all();
  assert.deepEqual(windowsAfterStale.results,beforeStale.results,"stale recovery must not change either platform cost window");
  const ledgerAfterStale=await db.prepare(`SELECT reservation_id,kind,COUNT(*) AS n FROM usage_ledger
    WHERE reservation_id IN (?,?) GROUP BY reservation_id,kind ORDER BY reservation_id,kind`)
    .bind(oldReservation.reservationId,replacementReservation.reservationId).all();
  assert.deepEqual(ledgerAfterStale.results,ledgerBeforeStale.results,"stale recovery must not add or alter ledger rows");
  assert.equal((await db.prepare("SELECT reserved_milli FROM usage_periods WHERE user_id='reclaim-owner'").first()).reserved_milli,1000);
}));


for(const settlement of ["upper-bound","reconciliation"]) {
  test(`a non-sentinel ${settlement} ledger error propagates and rolls back the full settlement batch`,async()=>withIsolatedUsageD1(async()=>{
    const reconciliation=settlement==="reconciliation";
    const {reservation}=await seedUncertainSettlementFixture({
      owner:`ledger-error-${settlement}-owner`,
      jobId:`ledger-error-${settlement}-job`,
      reconciliation
    });
    await assertSettlementStartingState(reservation.reservationId);
    await db.prepare(`CREATE TRIGGER reject_usage_settlement_ledger
      BEFORE INSERT ON usage_ledger
      WHEN NEW.kind IN ('COST_SETTLED_UPPER_BOUND','COST_RECONCILED')
      BEGIN SELECT RAISE(ABORT,'intentional non-sentinel ledger failure'); END`).run();
    if(!reconciliation) clockValue="2026-12-28T21:04:00.000Z";
    await assert.rejects(()=>gate().sweep(),/intentional non-sentinel ledger failure/);
    assert.equal((await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
      .bind(reservation.reservationId).first()).status,"UNCERTAIN");
    for(const [kind,start] of [["day","2026-12-26T00:00:00.000Z"],["month","2026-12-01T00:00:00.000Z"]]) {
      assert.deepEqual(await db.prepare("SELECT reserved_cost_micro_zar,actual_cost_micro_zar FROM platform_cost_windows WHERE kind=? AND window_start=?")
        .bind(kind,start).first(),{reserved_cost_micro_zar:3,actual_cost_micro_zar:0});
    }
    const ledgerKind=reconciliation?"COST_RECONCILED":"COST_SETTLED_UPPER_BOUND";
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_ledger WHERE reservation_id=? AND kind=?")
      .bind(reservation.reservationId,ledgerKind).first()).n,0);
  }));
}

});
