import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createD1TaskRepository } from "../../src/infrastructure/d1/task-repository.js";
import { createD1InterpretationJobRepository } from "../../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../../src/infrastructure/interpretation/runner.js";
import { createFakeInterpreter } from "../../src/infrastructure/interpretation/fake-interpreter.js";
import { createAesGcmSealer } from "../../src/infrastructure/crypto/aes-gcm-sealer.js";

function findWrangler() {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    const executable = join(directory, process.platform === "win32" ? "wrangler.cmd" : "wrangler");
    if (!existsSync(executable)) continue;
    try {
      const real = realpathSync(executable);
      const packageRoot = dirname(dirname(real));
      return createRequire(join(packageRoot, "package.json")).resolve("wrangler");
    } catch { /* try next PATH entry */ }
  }
  throw new Error("Wrangler was not found. Run this file through npm run test:d1.");
}
const wrangler = await import(pathToFileURL(findWrangler()).href);
if (typeof wrangler.getPlatformProxy !== "function") throw new Error("Wrangler getPlatformProxy is unavailable.");
const root = resolve(new URL("../..", import.meta.url).pathname);
const localDir = join(root, ".local");
mkdirSync(localDir, { recursive: true });
const persistPath = mkdtempSync(join(localDir, "d1-atomic-"));
const configPath = join(root, "wrangler.jsonc");
let proxy, db, repository;
const now = "2026-12-25T10:00:00.000Z";

before(async () => {
  execFileSync("wrangler", ["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",persistPath],
    { cwd: root, stdio: "inherit", env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" } });
  proxy = await wrangler.getPlatformProxy({ configPath, persist: { path: join(persistPath, "v3") }, remoteBindings: false });
  db = proxy.env.DB;
  repository = createD1TaskRepository(db, { now: () => new Date(now) });
  await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
    .bind("user-1","lookup-user-1","key-1","active",now,now).run();
  await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
    .bind("user-2","lookup-user-2","key-1","active",now,now).run();
});
after(async () => {
  await proxy?.dispose?.();
  rmSync(persistPath,{recursive:true,force:true});
});

async function seedTask(taskId, owner="user-1", state="RECEIVED", version=1, planHash=null) {
  await db.prepare("INSERT INTO core_tasks(task_id,lifecycle_status,created_at,updated_at,version,owner_user_id,plan_hash) VALUES(?,?,?,?,?,?,?)")
    .bind(taskId,state,now,now,version,owner,planHash).run();
}
function transition({taskId,ownerUserId="user-1",from="RECEIVED",to="CLARIFYING",version=1,
  transitionId,headHash=null,approval=null}) {
  return repository.transition({
    taskId,ownerUserId,expectedVersion:version,expectedHeadHash:headHash,from,to,transitionId,
    occurredAt:"2026-12-25T10:00:01.000Z",actor:"user",payload:{source:"d1-test"},
    nextHeadHash:"hash-"+transitionId,planHash:approval?.planHash??null,approval
  });
}

  test("D1 batch permits one concurrent transition and safely replays its ID", async () => {
    await seedTask("race-task");
    const attempts = await Promise.allSettled([
      transition({taskId:"race-task",transitionId:"race-a"}),
      transition({taskId:"race-task",to:"READY_FOR_REVIEW",transitionId:"race-b"})
    ]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(attempts.filter(x=>x.status==="rejected").length,1);
    const event = await db.prepare("SELECT transition_id,event_type FROM core_task_events WHERE task_id='race-task'").first();
    const current = await db.prepare("SELECT lifecycle_status,version FROM core_tasks WHERE task_id='race-task'").first();
    assert.equal((await transition({taskId:"race-task",from:"RECEIVED",to:current.lifecycle_status,transitionId:event.transition_id})).status,"already_applied");
    assert.equal(current.version,2);
  });

  test("D1 rejects illegal transition edges before writing", async () => {
    await seedTask("illegal-task");
    await assert.rejects(transition({taskId:"illegal-task",to:"COMPLETED",transitionId:"illegal-id"}),{code:"INVALID_TRANSITION_INPUT"});
    const row=await db.prepare("SELECT version FROM core_tasks WHERE task_id='illegal-task'").first();
    assert.equal(row.version,1);
  });

  test("D1 rolls back task update when event insert collides", async () => {
    await seedTask("rollback-task");
    await transition({taskId:"rollback-task",transitionId:"first-event"});
    await db.prepare(`CREATE TRIGGER force_event_insert_failure BEFORE INSERT ON core_task_events
      WHEN NEW.task_id='rollback-task' AND NEW.sequence_no=3
      BEGIN SELECT RAISE(ABORT,'forced event insert failure'); END`).run();
    await assert.rejects(transition({taskId:"rollback-task",from:"CLARIFYING",to:"READY_FOR_REVIEW",
      version:2,headHash:"hash-first-event",transitionId:"second-event"}),/forced event insert failure/);
    await db.prepare("DROP TRIGGER force_event_insert_failure").run();
    const task=await db.prepare("SELECT version,lifecycle_status,head_hash FROM core_tasks WHERE task_id='rollback-task'").first();
    assert.equal(task.version,2); assert.equal(task.lifecycle_status,"CLARIFYING"); assert.equal(task.head_hash,"hash-first-event");
    const events=await db.prepare("SELECT COUNT(*) AS count FROM core_task_events WHERE task_id='rollback-task'").first();
    assert.equal(events.count,1);
  });

  test("D1 rejects four invalid approval proofs without changing task or approval", async () => {
    const cases=[
      {owner:"user-2",plan:"plan-1",nonce:"nonce-1",expiry:"2026-12-26T10:00:00.000Z",suppliedOwner:"user-1",suppliedPlan:"plan-1",suppliedNonce:"nonce-1"},
      {owner:"user-1",plan:"other-plan",nonce:"nonce-2",expiry:"2026-12-26T10:00:00.000Z",suppliedOwner:"user-1",suppliedPlan:"other-plan",suppliedNonce:"nonce-2"},
      {owner:"user-1",plan:"plan-1",nonce:"actual-nonce",expiry:"2026-12-26T10:00:00.000Z",suppliedOwner:"user-1",suppliedPlan:"plan-1",suppliedNonce:"wrong-nonce"},
      {owner:"user-1",plan:"plan-1",nonce:"nonce-4",expiry:"2026-12-25T09:00:00.000Z",suppliedOwner:"user-1",suppliedPlan:"plan-1",suppliedNonce:"nonce-4",backdate:true}
    ];
    for(let i=0;i<cases.length;i++){
      const c=cases[i],taskId="bad-approval-"+i,approvalId="approval-"+i;
      await seedTask(taskId,"user-1","AWAITING_APPROVAL",2,"plan-1");
      await db.prepare("INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(approvalId,taskId,c.owner,c.plan,c.nonce,"summary","pending",now,c.expiry).run();
      await assert.rejects(repository.transition({
        taskId,ownerUserId:c.suppliedOwner,expectedVersion:2,expectedHeadHash:null,
        from:"AWAITING_APPROVAL",to:"APPROVED",transitionId:"bad-proof-"+i,
        occurredAt:c.backdate?"2026-12-25T08:00:00.000Z":"2026-12-25T10:00:01.000Z",actor:"user",payload:{},nextHeadHash:"bad-hash-"+i,
        planHash:c.suppliedPlan,approval:{approvalId,planHash:c.suppliedPlan,requestNonce:c.suppliedNonce}
      }),{code:"STALE_OR_ILLEGAL_TRANSITION"});
      const task=await db.prepare("SELECT lifecycle_status,version FROM core_tasks WHERE task_id=?").bind(taskId).first();
      const approval=await db.prepare("SELECT status FROM approvals WHERE approval_id=?").bind(approvalId).first();
      assert.equal(task.lifecycle_status,"AWAITING_APPROVAL"); assert.equal(task.version,2); assert.equal(approval.status,"pending");
    }
  });

  test("D1 atomically approves the exact plan and permits execution only with that live approval", async () => {
    const taskId="valid-approval-task",approvalId="valid-approval";
    await seedTask(taskId,"user-1","AWAITING_APPROVAL",2,"plan-live");
    await db.prepare("INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(approvalId,taskId,"user-1","plan-live","nonce-live","summary-live","pending",now,"2026-12-26T10:00:00.000Z").run();
    const proof={approvalId,planHash:"plan-live",requestNonce:"nonce-live"};
    assert.equal((await transition({taskId,from:"AWAITING_APPROVAL",to:"APPROVED",version:2,transitionId:"approval-transition",approval:proof})).status,"applied");
    const row=await db.prepare("SELECT status,transition_id FROM approvals WHERE approval_id=?").bind(approvalId).first();
    assert.equal(row.status,"approved"); assert.equal(row.transition_id,"approval-transition");
    const executed=await repository.transition({
      taskId,ownerUserId:"user-1",expectedVersion:3,expectedHeadHash:"hash-approval-transition",
      from:"APPROVED",to:"EXECUTING",transitionId:"execute-transition",
      occurredAt:"2026-12-25T10:00:02.000Z",actor:"user",payload:{},
      nextHeadHash:"hash-execute-transition",planHash:"plan-live",approval:proof
    });
    assert.equal(executed.status,"applied");
    const task=await db.prepare("SELECT lifecycle_status,version FROM core_tasks WHERE task_id=?").bind(taskId).first();
    assert.equal(task.lifecycle_status,"EXECUTING"); assert.equal(task.version,4);
  });

test("D1 refuses to pause an approval-gated task when no approval can be superseded", async () => {
  await seedTask("pause-without-approval","user-1","AWAITING_APPROVAL",2,"plan-missing");
  await assert.rejects(repository.transition({
    taskId:"pause-without-approval",ownerUserId:"user-1",expectedVersion:2,
    from:"AWAITING_APPROVAL",to:"PAUSED",transitionId:"pause-missing-approval",
    occurredAt:"2026-12-25T10:00:01.000Z",actor:"user",payload:{},
    nextHeadHash:"hash-pause-missing",planHash:"plan-missing"
  }),{code:"STALE_OR_ILLEGAL_TRANSITION"});
  const task=await db.prepare("SELECT lifecycle_status,version FROM core_tasks WHERE task_id='pause-without-approval'").first();
  assert.equal(task.lifecycle_status,"AWAITING_APPROVAL");
  assert.equal(task.version,2);
  const events=await db.prepare("SELECT COUNT(*) AS count FROM core_task_events WHERE task_id='pause-without-approval'").first();
  assert.equal(events.count,0);
});

test("pausing supersedes approvals and resuming forces review", async () => {
  await seedTask("pause-pending","user-1","AWAITING_APPROVAL",2,"plan-pending");
  await db.prepare("INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind("pause-pending-approval","pause-pending","user-1","plan-pending","nonce-pending","summary","pending",now,"2026-12-26T10:00:00.000Z").run();
  await repository.transition({
    taskId:"pause-pending",ownerUserId:"user-1",expectedVersion:2,from:"AWAITING_APPROVAL",to:"PAUSED",
    transitionId:"pause-pending-transition",occurredAt:"2026-12-25T10:00:01.000Z",actor:"user",
    payload:{},nextHeadHash:"hash-pause-pending",planHash:"plan-pending"
  });
  let approval=await db.prepare("SELECT status FROM approvals WHERE approval_id='pause-pending-approval'").first();
  assert.equal(approval.status,"superseded");
  await repository.transition({
    taskId:"pause-pending",ownerUserId:"user-1",expectedVersion:3,expectedHeadHash:"hash-pause-pending",
    from:"PAUSED",to:"READY_FOR_REVIEW",transitionId:"resume-pending-transition",
    occurredAt:"2026-12-25T10:00:02.000Z",actor:"user",payload:{},nextHeadHash:"hash-resume-pending",planHash:"plan-pending"
  });
  const task=await db.prepare("SELECT lifecycle_status FROM core_tasks WHERE task_id='pause-pending'").first();
  assert.equal(task.lifecycle_status,"READY_FOR_REVIEW");

  await seedTask("pause-approved","user-1","APPROVED",3,"plan-approved");
  await db.prepare("INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind("pause-approved-approval","pause-approved","user-1","plan-approved","nonce-approved","summary","approved",now,"2026-12-26T10:00:00.000Z").run();
  await repository.transition({
    taskId:"pause-approved",ownerUserId:"user-1",expectedVersion:3,from:"APPROVED",to:"PAUSED",
    transitionId:"pause-approved-transition",occurredAt:"2026-12-25T10:00:03.000Z",actor:"user",
    payload:{},nextHeadHash:"hash-pause-approved",planHash:"plan-approved"
  });
  approval=await db.prepare("SELECT status FROM approvals WHERE approval_id='pause-approved-approval'").first();
  assert.equal(approval.status,"superseded");
});

test("OUTCOME_UNKNOWN can retry only after recorded NOT_OCCURRED reconciliation", async () => {
  await seedTask("reconcile-task","user-1","OUTCOME_UNKNOWN",2);
  await assert.rejects(repository.transition({
    taskId:"reconcile-task",ownerUserId:"user-1",expectedVersion:2,from:"OUTCOME_UNKNOWN",to:"FAILED_RETRYABLE",
    transitionId:"retry-without-proof",occurredAt:"2026-12-25T10:00:01.000Z",actor:"system",
    payload:{},nextHeadHash:"hash-no-proof",planHash:null
  }),{code:"STALE_OR_ILLEGAL_TRANSITION"});
  await db.prepare("INSERT INTO reconciliation_records(reconciliation_id,task_id,outcome,reconciled_by,reconciled_at) VALUES(?,?,?,?,?)")
    .bind("reconcile-1","reconcile-task","NOT_OCCURRED","reviewer","2026-12-25T10:00:01.000Z").run();
  const result=await repository.transition({
    taskId:"reconcile-task",ownerUserId:"user-1",expectedVersion:2,from:"OUTCOME_UNKNOWN",to:"FAILED_RETRYABLE",
    transitionId:"retry-after-proof",occurredAt:"2026-12-25T10:00:02.000Z",actor:"system",
    payload:{},nextHeadHash:"hash-with-proof",planHash:null
  });
  assert.equal(result.status,"applied");
});


test("real D1 claims, seals and atomically completes one interpretation with one usage commit", async () => {
  const keyProvider={getEncryptionKey:()=>new Uint8Array(32).fill(7)};
  const sealer=createAesGcmSealer({keyProvider});
  await db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind("interpretation-conversation","user-1",now,now).run();
  const inboundPayload=await sealer.seal({
    ownerUserId:"user-1",payloadId:"interpretation-inbound-payload",purpose:"whatsapp-inbound",
    plaintext:JSON.stringify({type:"text",text:"Please help me"}),keyId:"seal-1"
  });
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(
      inboundPayload.payloadId,inboundPayload.ownerUserId,inboundPayload.purpose,inboundPayload.keyId,
      inboundPayload.algorithm,inboundPayload.nonceB64,inboundPayload.ciphertextB64,inboundPayload.authTagB64,now
    ).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("interpretation-event","provider-interpretation-1","user-1","interpretation-conversation",
      inboundPayload.payloadId,1798192800,now).run();

  let id=0;
  const ids={next:()=> "interpretation-generated-"+(++id)};
  const clock={now:()=>now};
  const jobs=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await jobs.createRecentJobs({limit:10}),1);
  await db.prepare("CREATE TABLE usage_commits(reservation_id TEXT PRIMARY KEY)").run();
  const gate={
    async reserve({jobId,generation}) { return {allowed:true,reservationId:"commit:"+jobId+":"+generation}; },
    prepareCommit(reservation) {
      return [db.prepare("INSERT INTO usage_commits(reservation_id) SELECT ? WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id='interpretation-generated-1' AND status='DONE')").bind(reservation.reservationId)];
    },
    prepareRelease() { return []; }
  };
  const result={
    v:1,kind:"informational",language:"en",summary:"A safe interpretation",
    capability_id:null,clarification:null,confidence:"medium",flags:[]
  };
  const runner=createInterpretationRunner({
    jobRepository:jobs,interpreterPort:createFakeInterpreter({responses:[{outcome:"ok",raw:JSON.stringify(result)}]}),
    usageGate:gate,payloadSealer:sealer,activeSealKeyId:"seal-1",clock,idGenerator:ids,
    appEnv:"test",enforcement:"enforce",enabled:"on"
  });
  assert.equal((await runner.runOne()).status,"done");
  const job=await db.prepare("SELECT status,current_reservation_id FROM interpretation_jobs WHERE inbound_event_id='interpretation-event'").first();
  assert.equal(job.status,"DONE");
  const stored=await db.prepare(`SELECT x.owner_user_id,p.purpose,p.key_id,x.kind,x.confidence
    FROM interpretations x JOIN protected_payloads p ON p.payload_id=x.result_payload_id
    WHERE x.job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id='interpretation-event')`).first();
  assert.equal(stored.owner_user_id,"user-1");
  assert.equal(stored.purpose,"interpretation-result");
  assert.equal(stored.key_id,"seal-1");
  assert.equal(stored.kind,"informational");
  assert.equal(stored.confidence,"medium");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM usage_commits").first()).count,1);
  assert.equal((await runner.runOne()).status,"empty");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM usage_commits").first()).count,1);
});
