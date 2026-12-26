import { test,before,after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync } from "node:fs";
import { delimiter,dirname,join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createD1UsageGate } from "../../src/infrastructure/interpretation/d1-usage-gate.js";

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
const persistPath=mkdtempSync(join(localDir,"d1-usage-"));
const configPath=join(root,"wrangler.jsonc");
let proxy,db,clockValue="2026-12-26T21:00:00.000Z";
let id=0;
const ids={next:()=> "usage-test-"+(++id)};
const clock={now:()=>clockValue};
const now=()=>clockValue;
const auditHash="a".repeat(64);

before(async()=>{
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
async function seedCostConfig({limits=true,bounds=true}={}) {
  if(bounds) {
    const roles=["primary","primary_retry","fallback"];
    for(const role of roles) await db.prepare(`INSERT OR IGNORE INTO operation_cost_bounds
      (op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,
       output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from)
      VALUES('interpretation_text',?,21008,400,1,1,1,'ZAR','2026-12-26T00:00:00.000Z')`)
      .bind(role).run();
  }
  if(limits) await db.batch([
    db.prepare("INSERT OR IGNORE INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('day',1000000,'ZAR','2026-12-26T00:00:00.000Z')"),
    db.prepare("INSERT OR IGNORE INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from) VALUES('month',5000000,'ZAR','2026-12-26T00:00:00.000Z')")
  ]);
  await db.prepare(`INSERT INTO config_audit(audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
    VALUES('usage-test-config-'||?,'test','test_config',NULL,?,'D1 usage gate fixture','2026-12-26T00:00:00.000Z')`)
    .bind(String(id),auditHash).run();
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

test("missing cost bounds or platform limits deny before any usage reservation",async()=>{
  await seedJob("missing-config-owner","missing-config-job");
  const result=await reserve("missing-config-owner","missing-config-job");
  assert.equal(result.allowed,false);
  assert.equal(result.reason,"COST_BOUND_UNAVAILABLE");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_reservations").first()).n,0);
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
  const released=await db.batch(usage.prepareRelease({reservationId:result.reservationId}));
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
