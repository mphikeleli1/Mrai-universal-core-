import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createD1TaskRepository } from "../../src/infrastructure/d1/task-repository.js";
import { createAuditService } from "../../src/core/audit/audit-service.js";
import { createD1InterpretationJobRepository } from "../../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../../src/infrastructure/interpretation/runner.js";
import { createFakeInterpreter } from "../../src/infrastructure/interpretation/fake-interpreter.js";
import { createAesGcmSealer } from "../../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createD1IntakeHandler } from "../../src/infrastructure/intake/handler.js";
import { createD1IntakeContextProvider } from "../../src/infrastructure/intake/context-provider.js";
import { createIntakeSweeper } from "../../src/infrastructure/intake/sweeper.js";
import { createCapabilityRegistry } from "../../src/core/capabilities/registry.js";
import { sha256Hex } from "../../src/core/security/canonical-json.js";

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
    if (current.lifecycle_status==="CLARIFYING") {
      await repository.transition({
        taskId:"race-task",ownerUserId:"user-1",expectedVersion:2,expectedHeadHash:"hash-"+event.transition_id,
        from:"CLARIFYING",to:"READY_FOR_REVIEW",transitionId:"race-cleanup",
        occurredAt:"2026-12-25T10:00:02.000Z",actor:"system",payload:{cleanup:true},
        nextHeadHash:"hash-race-cleanup",planHash:null
      });
    }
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
  assert.equal(await jobs.createRecentJobs({limit:10}),0,"the unique inbound-event key prevents duplicate jobs");
  await db.prepare("CREATE TABLE IF NOT EXISTS usage_commits(reservation_id TEXT PRIMARY KEY)").run();
  const operationTypes=[];
  const gate={
    async reserve({jobId,generation}) { return {allowed:true,reservationId:"commit:"+jobId+":"+generation}; },
    prepareCommit(reservation,operationType) {
      operationTypes.push(operationType);
      return [db.prepare("INSERT INTO usage_commits(reservation_id) SELECT ? WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id='interpretation-generated-1' AND status='DONE') AND EXISTS(SELECT 1 FROM interpretations WHERE job_id='interpretation-generated-1')").bind(reservation.reservationId)];
    },
    prepareRelease() { return []; },
    reservationGuard() { return { sql: "1=1", params: [] }; }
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
  assert.deepEqual(operationTypes,["interpretation_text"]);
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
  const sealedRow=await db.prepare(`SELECT payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64
    FROM protected_payloads WHERE payload_id=(SELECT result_payload_id FROM interpretations
      WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id='interpretation-event'))`).first();
  const opened=await sealer.open({
    payloadId:sealedRow.payload_id,ownerUserId:sealedRow.owner_user_id,purpose:sealedRow.purpose,
    keyId:sealedRow.key_id,algorithm:sealedRow.algorithm,nonceB64:sealedRow.nonce_b64,
    ciphertextB64:sealedRow.ciphertext_b64,authTagB64:sealedRow.auth_tag_b64
  });
  assert.equal(JSON.parse(opened).summary,"A safe interpretation");
  await assert.rejects(sealer.open({
    payloadId:sealedRow.payload_id,ownerUserId:"user-2",purpose:sealedRow.purpose,
    keyId:sealedRow.key_id,algorithm:sealedRow.algorithm,nonceB64:sealedRow.nonce_b64,
    ciphertextB64:sealedRow.ciphertext_b64,authTagB64:sealedRow.auth_tag_b64
  }));
  const attemptRow=await db.prepare("SELECT attempt_id FROM interpretation_attempts WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id='interpretation-event')").first();
  const interpretationRow=await db.prepare("SELECT interpretation_id FROM interpretations WHERE job_id=(SELECT job_id FROM interpretation_jobs WHERE inbound_event_id='interpretation-event')").first();
  await assert.rejects(db.prepare("UPDATE interpretation_attempts SET reason_code='tamper' WHERE attempt_id=?").bind(attemptRow.attempt_id).run(),/append-only/);
  await assert.rejects(db.prepare("DELETE FROM interpretation_attempts WHERE attempt_id=?").bind(attemptRow.attempt_id).run(),/append-only/);
  await assert.rejects(db.prepare("UPDATE interpretations SET kind='refuse' WHERE interpretation_id=?").bind(interpretationRow.interpretation_id).run(),/immutable/);
  await assert.rejects(db.prepare("DELETE FROM interpretations WHERE interpretation_id=?").bind(interpretationRow.interpretation_id).run(),/immutable/);
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM usage_commits").first()).count,1);
  assert.equal((await runner.runOne()).status,"empty");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM usage_commits").first()).count,1);
});


test("D1 rejects stale fencing, recovers expired leases with a new generation and commits only the current generation", async () => {
  const sealer=createAesGcmSealer({keyProvider:{getEncryptionKey:()=>new Uint8Array(32).fill(9)}});
  await db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind("stale-conversation","user-2",now,now).run();
  const inbound=await sealer.seal({ownerUserId:"user-2",payloadId:"stale-inbound-payload",purpose:"whatsapp-inbound",
    plaintext:JSON.stringify({type:"text",text:"stale fence test"}),keyId:"seal-1"});
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(inbound.payloadId,inbound.ownerUserId,inbound.purpose,inbound.keyId,
      inbound.algorithm,inbound.nonceB64,inbound.ciphertextB64,inbound.authTagB64,now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("stale-event","provider-stale-1","user-2","stale-conversation",inbound.payloadId,1798192800,now).run();
  let sequence=0;
  const ids={next:()=> "stale-generated-"+(++sequence)};
  const clock={now:()=>now};
  const jobs=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await jobs.createRecentJobs({limit:10}),1);
  const candidate=await jobs.findNextPending();
  const claims=await Promise.all([
    jobs.claim({jobId:candidate.job_id,generation:0,reservationId:"stale-res-a",fencingToken:"fence-a"}),
    jobs.claim({jobId:candidate.job_id,generation:0,reservationId:"stale-res-b",fencingToken:"fence-b"})
  ]);
  assert.equal(claims.filter(Boolean).length,1);
  const oldWorker=claims.find(Boolean);
  await db.prepare("UPDATE interpretation_jobs SET fencing_token='fence-replaced' WHERE job_id=?")
    .bind(candidate.job_id).run();
  await db.prepare("CREATE TABLE IF NOT EXISTS usage_commits(reservation_id TEXT PRIMARY KEY)").run();
  const gate={
    prepareCommit(reservation) {
      return [db.prepare("INSERT INTO usage_commits(reservation_id) SELECT ? WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id=? AND status='DONE')")
        .bind(reservation.reservationId,candidate.job_id)];
    },
    prepareRelease(){return [];},
    reservationGuard(){return {sql:"1=1",params:[]};}
  };
  const staleResult=await sealer.seal({ownerUserId:"user-2",payloadId:"stale-result-payload",purpose:"interpretation-result",
    plaintext:JSON.stringify({v:1,kind:"informational",language:"en",summary:"stale",capability_id:null,clarification:null,confidence:"low",flags:[]}),keyId:"seal-1"});
  assert.equal((await jobs.complete({
    job:oldWorker,interpretationId:"stale-interpretation",payload:staleResult,
    result:{kind:"informational",confidence:"low"},reservation:{reservationId:oldWorker.current_reservation_id},gate
  })).status,"rejected");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretations WHERE job_id=?").bind(candidate.job_id).first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE payload_id='stale-result-payload'").first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_commits WHERE reservation_id LIKE 'stale-res-%'").first()).n,0);

  await db.prepare("UPDATE interpretation_jobs SET lease_expires_at='2026-12-25T09:59:59.000Z' WHERE job_id=?").bind(candidate.job_id).run();
  assert.equal(await jobs.recoverExpiredRunning({gate}),1);
  const recovered=await db.prepare("SELECT status,generation,current_reservation_id FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first();
  assert.equal(recovered.status,"PENDING");
  assert.equal(recovered.generation,1);
  assert.equal(recovered.current_reservation_id,null);
  const currentJob=await jobs.claim({jobId:candidate.job_id,generation:1,reservationId:"current-generation-res",fencingToken:"fence-generation-1"});
  assert.ok(currentJob);
  const currentPayload=await sealer.seal({ownerUserId:"user-2",payloadId:"current-generation-result",purpose:"interpretation-result",
    plaintext:JSON.stringify({v:1,kind:"informational",language:"en",summary:"current",capability_id:null,clarification:null,confidence:"low",flags:[]}),keyId:"seal-1"});
  assert.equal((await jobs.complete({
    job:currentJob,interpretationId:"current-generation-interpretation",payload:currentPayload,
    result:{kind:"informational",confidence:"low"},reservation:{reservationId:"current-generation-res"},gate
  })).status,"done");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_commits WHERE reservation_id='current-generation-res'").first()).n,1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_commits WHERE reservation_id LIKE 'stale-res-%'").first()).n,0);
});

test("D1 expires pending jobs at 48 hours and resets the 200-primary-attempt cap at UTC midnight", async () => {
  await db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-2','stale-conversation','stale-inbound-payload',1798192800,?,'RECEIVED_PENDING_INTERPRETATION')")
    .bind("expiry-event-old","provider-expiry-old","2026-12-23T09:59:59.000Z").run();
  await db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-2','stale-conversation','stale-inbound-payload',1798192800,?,'RECEIVED_PENDING_INTERPRETATION')")
    .bind("expiry-event-young","provider-expiry-young","2026-12-23T10:00:01.000Z").run();
  await db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES('expired-old','expiry-event-old','user-2','PENDING','2026-12-23T09:59:59.000Z',?)").bind(now).run();
  await db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES('not-expired','expiry-event-young','user-2','PENDING','2026-12-23T10:00:01.000Z',?)").bind(now).run();
  const clock={now:()=>now};
  const ids={next:(()=>{let n=0;return()=> "cap-id-"+(++n);})()};
  const jobs=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await jobs.expireOldPending(),1);
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id='expired-old'").first()).status,"FAILED_FINAL");
  assert.equal((await db.prepare("SELECT reason_code,model_role,model_id,outcome FROM interpretation_attempts WHERE job_id='expired-old'").first()).reason_code,"JOB_EXPIRED");
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id='not-expired'").first()).status,"PENDING");

  await db.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status) VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-2','stale-conversation','stale-inbound-payload',1798192800,?,'RECEIVED_PENDING_INTERPRETATION')")
    .bind("cap-event","provider-cap","2026-12-25T10:00:00.000Z").run();
  await db.prepare("INSERT INTO interpretation_jobs(job_id,inbound_event_id,owner_user_id,status,created_at,updated_at) VALUES('cap-job','cap-event','user-2','PENDING',?,?)")
    .bind(now,now).run();
  const attempts=[];
  for(let n=1;n<=200;n++) attempts.push(db.prepare(`INSERT INTO interpretation_attempts
    (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at)
    VALUES(?, 'cap-job', ?, 'cap-fence', 'primary', 'fake', 'v1', 'hash', 'valid', NULL, '2026-12-25T12:00:00.000Z')`).bind("cap-attempt-"+n,n));
  await db.batch(attempts);
  assert.equal(await jobs.findNextPending(),null,"200 primary attempts exhaust the UTC day");
  const nextDayJobs=createD1InterpretationJobRepository(db,{
    clock:{now:()=>"2026-12-26T00:00:00.000Z"},idGenerator:ids
  });
  assert.equal((await nextDayJobs.findNextPending()).job_id,"not-expired",
    "the next UTC date resets the anti-abuse cap");
});


test("D1 rolls back job, sealed payload and interpretation when the usage commit fails", async () => {
  const sealer=createAesGcmSealer({keyProvider:{getEncryptionKey:()=>new Uint8Array(32).fill(11)}});
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-1','interpretation-conversation','interpretation-inbound-payload',1798192800,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("commit-failure-event","provider-commit-failure",now).run();
  let id=0;
  const ids={next:()=> "commit-failure-id-"+(++id)};
  const clock={now:()=>now};
  const jobs=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await jobs.createRecentJobs({limit:10}),1);
  const candidate=await jobs.findNextPending();
  const job=await jobs.claim({jobId:candidate.job_id,generation:0,reservationId:"commit-fails",fencingToken:"commit-fence"});
  const result={kind:"informational",confidence:"low"};
  const payload=await sealer.seal({ownerUserId:"user-1",payloadId:"commit-failure-result",purpose:"interpretation-result",
    plaintext:JSON.stringify({v:1,kind:"informational",language:"en",summary:"rollback",capability_id:null,clarification:null,confidence:"low",flags:[]}),keyId:"seal-1"});
  await db.prepare(`CREATE TRIGGER fail_usage_commit BEFORE INSERT ON usage_commits
    WHEN NEW.reservation_id='commit-fails'
    BEGIN SELECT RAISE(ABORT,'forced usage commit failure'); END`).run();
  const gate={
    prepareCommit(reservation) {
      return [db.prepare("INSERT INTO usage_commits(reservation_id) SELECT ? WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id=? AND status='DONE') AND EXISTS(SELECT 1 FROM interpretations WHERE job_id=?)")
        .bind(reservation.reservationId,candidate.job_id,candidate.job_id)];
    },
    prepareRelease(){return [];},
    reservationGuard(){return {sql:"1=1",params:[]};}
  };
  await assert.rejects(jobs.complete({job,interpretationId:"commit-failure-interpretation",payload,result,
    reservation:{reservationId:"commit-fails"},gate}),/forced usage commit failure/);
  await db.prepare("DROP TRIGGER fail_usage_commit").run();
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first()).status,"RUNNING");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE payload_id='commit-failure-result'").first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretations WHERE job_id=?").bind(candidate.job_id).first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage_commits WHERE reservation_id='commit-fails'").first()).n,0);
  assert.equal((await jobs.failFinal({job,reason:"ATTEMPTS_EXHAUSTED",reservation:{reservationId:"commit-fails"},gate})).status,"failed");
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first()).status,"FAILED_FINAL");
  assert.equal((await db.prepare("SELECT reason_code FROM interpretation_attempts WHERE job_id=? ORDER BY attempt_number DESC LIMIT 1").bind(candidate.job_id).first()).reason_code,"ATTEMPTS_EXHAUSTED");
});

test("D1 refuses completion and final failure when the reservation guard is false", async () => {
  const sealer=createAesGcmSealer({keyProvider:{getEncryptionKey:()=>new Uint8Array(32).fill(13)}});
  const inbound=await sealer.seal({ownerUserId:"user-1",payloadId:"guard-inbound-payload",purpose:"whatsapp-inbound",
    plaintext:JSON.stringify({type:"text",text:"guard test"}),keyId:"seal-1"});
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(inbound.payloadId,inbound.ownerUserId,inbound.purpose,inbound.keyId,
      inbound.algorithm,inbound.nonceB64,inbound.ciphertextB64,inbound.authTagB64,now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-1','interpretation-conversation',?,1798192800,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("guard-event","provider-guard",inbound.payloadId,now).run();
  let id=0;
  const ids={next:()=> "guard-id-"+(++id)};
  const jobs=createD1InterpretationJobRepository(db,{clock:{now:()=>now},idGenerator:ids});
  assert.equal(await jobs.createRecentJobs({limit:10}),1);
  const candidate=await jobs.findNextPending();
  const job=await jobs.claim({jobId:candidate.job_id,generation:0,reservationId:"guard-reservation",fencingToken:"guard-fence"});
  const payload=await sealer.seal({ownerUserId:"user-1",payloadId:"guard-result-payload",purpose:"interpretation-result",
    plaintext:JSON.stringify({v:1,kind:"informational",language:"en",summary:"guarded",capability_id:null,clarification:null,confidence:"low",flags:[]}),keyId:"seal-1"});
  const gate={
    reservationGuard(){return {sql:"0",params:[]};},
    prepareCommit(){return [];},
    prepareRelease(){return [];}
  };
  const settlement={job,interpretationId:"guard-interpretation",payload,
    result:{kind:"informational",confidence:"low"},reservation:{reservationId:"guard-reservation"},gate};
  assert.equal((await jobs.complete(settlement)).status,"rejected");
  assert.equal((await jobs.failFinal({...settlement,reason:"ATTEMPTS_EXHAUSTED"})).status,"rejected");
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first()).status,"RUNNING");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretations WHERE job_id=?").bind(candidate.job_id).first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE payload_id='guard-result-payload'").first()).n,0);
});

test("D1 keeps a 60-second interpretation inside the minimum 120-second lease", async () => {
  const sealer=createAesGcmSealer({keyProvider:{getEncryptionKey:()=>new Uint8Array(32).fill(15)}});
  let time=Date.parse(now);
  const clock={now:()=>new Date(time).toISOString()};
  const inbound=await sealer.seal({ownerUserId:"user-1",payloadId:"lease-inbound-payload",purpose:"whatsapp-inbound",
    plaintext:JSON.stringify({type:"text",text:"lease test"}),keyId:"seal-1"});
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(inbound.payloadId,inbound.ownerUserId,inbound.purpose,inbound.keyId,
      inbound.algorithm,inbound.nonceB64,inbound.ciphertextB64,inbound.authTagB64,now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-1','interpretation-conversation',?,1798192800,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("lease-event","provider-lease",inbound.payloadId,now).run();
  const ids={next:(()=>{let n=0;return()=> "lease-id-"+(++n);})()};
  const jobs=createD1InterpretationJobRepository(db,{clock,idGenerator:ids});
  assert.equal(await jobs.createRecentJobs({limit:10}),1);
  const candidate=await jobs.findNextPending();
  const claimed=await jobs.claim({jobId:candidate.job_id,generation:0,reservationId:"lease-reservation",fencingToken:"lease-fence"});
  assert.equal(Date.parse(claimed.lease_expires_at)-time,120000);
  const gate={prepareRelease(){return [];}};
  time+=60000; // Simulated maximum 60-second provider-call window.
  assert.equal(await jobs.recoverExpiredRunning({gate}),0);
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first()).status,"RUNNING");
  time+=60001;
  assert.ok((await jobs.recoverExpiredRunning({gate}))>=1);
  assert.equal((await db.prepare("SELECT status FROM interpretation_jobs WHERE job_id=?").bind(candidate.job_id).first()).status,"PENDING");
});



async function ensureIdentity(owner) {
  await db.prepare("INSERT OR IGNORE INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(owner,"lookup-"+owner,"key-1",now,now).run();
}
async function seedIntakeInterpretation({owner,suffix,result}) {
  await ensureIdentity(owner);
  const conversationId="intake-conversation-"+owner;
  await db.prepare("INSERT OR IGNORE INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind(conversationId,owner,now,now).run();
  const sealer=createAesGcmSealer({keyProvider:{getEncryptionKey:()=>new Uint8Array(32).fill(7)}});
  const inboundPayload=await sealer.seal({
    ownerUserId:owner,payloadId:"inbound-payload-"+suffix,purpose:"whatsapp-inbound",
    plaintext:JSON.stringify({type:"text",text:"Please help with this request"}),keyId:"seal-1"
  });
  const resultPayload=await sealer.seal({
    ownerUserId:owner,payloadId:"result-payload-"+suffix,purpose:"interpretation-result",
    plaintext:JSON.stringify(result),keyId:"seal-1"
  });
  for(const sealed of [inboundPayload,resultPayload]) {
    await db.prepare(`INSERT INTO protected_payloads
      (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(
        sealed.payloadId,sealed.ownerUserId,sealed.purpose,sealed.keyId,sealed.algorithm,
        sealed.nonceB64,sealed.ciphertextB64,sealed.authTagB64,now
      ).run();
  }
  const eventId="inbound-event-"+suffix;
  const jobId="done-job-"+suffix;
  const interpretationId="interpretation-"+suffix;
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,
     conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind(eventId,"provider-"+suffix,owner,conversationId,inboundPayload.payloadId,1798192800,now).run();
  await db.prepare(`INSERT INTO interpretation_jobs
    (job_id,inbound_event_id,owner_user_id,status,created_at,updated_at)
    VALUES(?,?,?,'DONE',?,?)`).bind(jobId,eventId,owner,now,now).run();
  await db.prepare(`INSERT INTO interpretations
    (interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at)
    VALUES(?,?,?,?,1,?,?,?)`).bind(
      interpretationId,jobId,owner,resultPayload.payloadId,result.kind,result.confidence,now
    ).run();
  return {interpretationId,conversationId,sealer};
}
function fixturePack(id,label,risk="low") {
  return {capability_id:id,label,risk_class:risk,required_information:[],consent_scopes:[],review_requirements:[]};
}

test("real D1 intake handles food and permit fixture packs through the same handler",async()=>{
  const owner="intake-fixture-owner";
  const food=await seedIntakeInterpretation({owner,suffix:"fixture-food",result:{
    v:1,kind:"clarify",language:"en",summary:"The user wants food delivered.",
    capability_id:"fixture.food",clarification:"Which suburb should I use?",
    confidence:"high",flags:[]
  }});
  const followup=await seedIntakeInterpretation({owner,suffix:"fixture-food-followup",result:{
    v:1,kind:"clarify",language:"en",summary:"The user again asks for food delivery.",
    capability_id:"fixture.food",clarification:"What delivery address should I use?",
    confidence:"high",flags:[]
  }});
  const permit=await seedIntakeInterpretation({owner,suffix:"fixture-permit",result:{
    v:1,kind:"propose",language:"en",summary:"The user needs help with a permit.",
    capability_id:"fixture.permit",clarification:null,confidence:"high",flags:["emergency"]
  }});
  const registry=createCapabilityRegistry([
    fixturePack("fixture.food","food delivery"),
    fixturePack("fixture.permit","permit application","regulated")
  ]);
  let n=0;
  const ids={next:()=> "intake-fixture-id-"+(++n)};
  const handler=createD1IntakeHandler({
    db,taskRepository:repository,payloadSealer:food.sealer,activeSealKeyId:"seal-1",
    clock:{now:()=>now},idGenerator:ids,capabilityRegistry:registry,enabled:"on"
  });
  const sweeps=await Promise.all([handler.handlePending({limit:10}),handler.handlePending({limit:10})]);
  assert.ok(sweeps.reduce((total,result)=>total+result.handled,0)>=3);
  assert.equal((await handler.handleOne(food.interpretationId)).status,"already_handled");
  const tasks=await db.prepare("SELECT task_id,lifecycle_status FROM core_tasks WHERE owner_user_id=? ORDER BY task_id").bind(owner).all();
  assert.deepEqual((tasks.results||[]).map(x=>x.lifecycle_status).sort(),["CLARIFYING","RECEIVED"]);
  const clarifyingTask=tasks.results.find(task=>task.lifecycle_status==="CLARIFYING");
  const audit=createAuditService({repository});
  const handlerEvents=await repository.listEvents(clarifyingTask.task_id);
  const handlerChain=await audit.verifyChain(clarifyingTask.task_id);
  assert.equal(handlerChain.valid,true);
  assert.equal(handlerChain.eventCount,1);
  assert.equal(handlerChain.headHash,handlerEvents.at(-1).integrityHash);
  const handling=await db.prepare("SELECT COUNT(*) AS n FROM interpretation_handling WHERE owner_user_id=?").bind(owner).first();
  assert.equal(handling.n,3);
  const messages=await db.prepare(`SELECT p.payload_id,p.owner_user_id,p.purpose,p.key_id,p.algorithm,p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
    FROM outbound_messages o JOIN protected_payloads p ON p.payload_id=o.payload_id
    WHERE o.owner_user_id=? ORDER BY o.idempotency_key`).bind(owner).all();
  assert.equal(messages.results.length,4);
  const texts=[];
  for(const row of messages.results) {
    texts.push(JSON.parse(await food.sealer.open({
      payloadId:row.payload_id,ownerUserId:row.owner_user_id,purpose:row.purpose,keyId:row.key_id,
      algorithm:row.algorithm,nonceB64:row.nonce_b64,ciphertextB64:row.ciphertext_b64,authTagB64:row.auth_tag_b64
    })).text);
  }
  assert.ok(texts.includes("Which suburb should I use?"));
  assert.ok(texts.includes("I'm still waiting on your answer about food delivery. Please answer that first."));
  assert.ok(texts.includes("I've recorded your request for permit application."));
  assert.ok(texts.includes("If you or someone else is in danger, call 10111 (police), 10177 (ambulance and fire) or 112 from a mobile phone."));
  const contextProvider=createD1IntakeContextProvider({db,payloadSealer:food.sealer,capabilityRegistry:registry});
  const context=await contextProvider.getContext({ownerUserId:owner});
  assert.deepEqual(context,{
    openQuestion:"Which suburb should I use?",
    originalRequestSummary:"The user wants food delivered."
  });
  assert.ok(Array.from(context.openQuestion+context.originalRequestSummary).length<=1000);
  assert.equal(await contextProvider.getContext({ownerUserId:"user-1"}),null);
});

test("real D1 rolls the complete intake batch back at every statement boundary and safely retries",async()=>{
  const cases=[
    {name:"handling insert",table:"interpretation_handling",when:(owner,suffix)=>`NEW.interpretation_id='interpretation-${suffix}'`},
    {name:"task create",table:"core_tasks",when:(owner,suffix)=>`NEW.task_id='${suffix}-task-1'`,event:"INSERT"},
    {name:"task transition",table:"core_tasks",when:(owner,suffix)=>`NEW.task_id='${suffix}-task-1'`,event:"UPDATE"},
    {name:"task event",table:"core_task_events",when:(owner,suffix)=>`NEW.task_id='${suffix}-task-1'`},
    {name:"sealed outbound payload",table:"protected_payloads",when:owner=>`NEW.owner_user_id='${owner}' AND NEW.purpose='whatsapp-outbound'`},
    {name:"outbound message",table:"outbound_messages",when:owner=>`NEW.owner_user_id='${owner}'`}
  ];
  for(let index=0;index<cases.length;index++) {
    const item=cases[index],suffix="rollback-intake-"+index,owner="rollback-owner-"+index;
    const fixture=await seedIntakeInterpretation({owner,suffix,result:{
      v:1,kind:"clarify",language:"en",summary:"The user wants food delivery.",
      capability_id:"fixture.food",clarification:"Which suburb?",confidence:"high",flags:[]
    }});
    const registry=createCapabilityRegistry([fixturePack("fixture.food","food delivery")]);
    let sequence=0;
    const ids={next:()=>suffix+"-task-"+(++sequence)};
    const handler=createD1IntakeHandler({
      db,taskRepository:repository,payloadSealer:fixture.sealer,activeSealKeyId:"seal-1",
      clock:{now:()=>now},idGenerator:ids,capabilityRegistry:registry,enabled:"on"
    });
    const trigger="fail_intake_boundary_"+index;
    const event=item.event||"INSERT";
    await db.prepare(`CREATE TRIGGER ${trigger} BEFORE ${event} ON ${item.table}
      WHEN ${item.when(owner,suffix)}
      BEGIN SELECT RAISE(ABORT,'forced intake statement failure'); END`).run();
    await assert.rejects(handler.handleOne(fixture.interpretationId),/forced intake statement failure/);
    await db.prepare(`DROP TRIGGER ${trigger}`).run();
    const handled=await db.prepare("SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?").bind(fixture.interpretationId).first();
    const tasks=await db.prepare("SELECT COUNT(*) AS n FROM core_tasks WHERE owner_user_id=?").bind(owner).first();
    const messages=await db.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE owner_user_id=?").bind(owner).first();
    const outbound=await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE owner_user_id=? AND purpose='whatsapp-outbound'").bind(owner).first();
    assert.equal(handled.n,0,item.name+" handling rollback");
    assert.equal(tasks.n,0,item.name+" task rollback");
    assert.equal(messages.n,0,item.name+" outbox rollback");
    assert.equal(outbound.n,0,item.name+" payload rollback");
    assert.equal((await handler.handleOne(fixture.interpretationId)).status,"handled",item.name+" retry");
  }

  const suffix="rollback-intake-tripwire",owner="rollback-owner-tripwire";
  const fixture=await seedIntakeInterpretation({owner,suffix,result:{
    v:1,kind:"clarify",language:"en",summary:"The user wants food delivery.",
    capability_id:"fixture.food",clarification:"Which suburb?",confidence:"high",flags:[]
  }});
  const handler=createD1IntakeHandler({
    db,taskRepository:repository,payloadSealer:fixture.sealer,activeSealKeyId:"seal-1",
    clock:{now:()=>now},idGenerator:{next:(()=>{let n=0;return()=>suffix+"-id-"+(++n);})()},
    capabilityRegistry:createCapabilityRegistry([fixturePack("fixture.food","food delivery")]),enabled:"on"
  });
  await db.prepare("DELETE FROM allowed_transitions WHERE from_state='RECEIVED' AND to_state='CLARIFYING'").run();
  await assert.rejects(handler.handleOne(fixture.interpretationId),/CHECK constraint failed/);
  await db.prepare("INSERT INTO allowed_transitions(from_state,to_state) VALUES('RECEIVED','CLARIFYING')").run();
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM interpretation_handling WHERE interpretation_id=?").bind(fixture.interpretationId).first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM core_tasks WHERE owner_user_id=?").bind(owner).first()).n,0);
  assert.equal((await handler.handleOne(fixture.interpretationId)).status,"handled");
});

test("24-hour clarification expiry uses the Batch A transition and hash chain; repeat is a no-op",async()=>{
  const owner="intake-expiry-owner";
  await ensureIdentity(owner);
  const taskId="intake-expiry-task";
  await seedTask(taskId,owner);
  const initialEvent={eventId:"intake-expiry-start",taskId,eventType:"TASK_CLARIFYING",
    occurredAt:"2026-12-25T10:00:01.000Z",actor:"system",
    payload:{interpretationId:"prior-interpretation"},previousHash:null};
  const initialHash=await sha256Hex(initialEvent);
  await repository.transition({
    taskId,ownerUserId:owner,expectedVersion:1,expectedHeadHash:null,from:"RECEIVED",to:"CLARIFYING",
    transitionId:initialEvent.eventId,occurredAt:initialEvent.occurredAt,actor:initialEvent.actor,
    payload:initialEvent.payload,nextHeadHash:initialHash,planHash:null
  });
  // Keep other test fixtures out of this global sweeper run; only this task is expired.
  await db.prepare("UPDATE core_tasks SET updated_at=? WHERE lifecycle_status='CLARIFYING' AND task_id<>?")
    .bind("2026-12-26T10:00:02.000Z",taskId).run();
  const sweeper=createIntakeSweeper({
    db,handler:{handlePending:async()=>({handled:0})},taskRepository:repository,
    clock:{now:()=>"2026-12-26T10:00:02.000Z"},
    idGenerator:{next:()=>"intake-expiry-final"},enabled:"on"
  });
  assert.ok((await sweeper.run()).expired>=1);
  await sweeper.run();
  const task=await db.prepare("SELECT lifecycle_status,version FROM core_tasks WHERE task_id=?").bind(taskId).first();
  assert.equal(task.lifecycle_status,"EXPIRED");
  assert.equal(task.version,3);
  const events=await repository.listEvents(taskId);
  assert.equal(events.length,2);
  assert.equal(events[1].eventType,"TASK_EXPIRED");
  assert.equal(events[1].previousHash,events[0].integrityHash);
  const hash=await sha256Hex({
    eventId:events[1].eventId,taskId,eventType:events[1].eventType,
    occurredAt:events[1].occurredAt,actor:events[1].actor,payload:events[1].payload,
    previousHash:events[1].previousHash
  });
  assert.equal(events[1].integrityHash,hash);
  const audit=createAuditService({repository});
  const chain=await audit.verifyChain(taskId);
  assert.equal(chain.valid,true);
  assert.equal(chain.eventCount,2);
  assert.equal(chain.headHash,events.at(-1).integrityHash);
});

test("stale 24-hour expiry racing a user's answer cannot both transition the task",async()=>{
  const owner="intake-expiry-race-owner";
  await ensureIdentity(owner);
  const taskId="intake-expiry-race-task";
  await seedTask(taskId,owner);
  await repository.transition({
    taskId,ownerUserId:owner,expectedVersion:1,expectedHeadHash:null,from:"RECEIVED",to:"CLARIFYING",
    transitionId:"intake-expiry-race-start",occurredAt:"2026-12-25T10:00:01.000Z",actor:"system",
    payload:{interpretationId:"prior-race-interpretation"},nextHeadHash:"hash-intake-expiry-race-start",planHash:null
  });
  const sweeper=createIntakeSweeper({
    db,handler:{handlePending:async()=>({handled:0})},taskRepository:repository,
    clock:{now:()=>"2026-12-26T10:00:02.000Z"},
    idGenerator:{next:()=>"intake-expiry-race-expiry"},enabled:"on"
  });
  const answerEvent={eventId:"intake-expiry-race-answer",taskId,eventType:"TASK_READY_FOR_REVIEW",
    occurredAt:"2026-12-26T10:00:02.000Z",actor:"user",payload:{source:"clarification-answer"},
    previousHash:"hash-intake-expiry-race-start"};
  const answerHash=await sha256Hex(answerEvent);
  const results=await Promise.allSettled([
    sweeper.run(),
    repository.transition({
      taskId,ownerUserId:owner,expectedVersion:2,expectedHeadHash:"hash-intake-expiry-race-start",
      from:"CLARIFYING",to:"READY_FOR_REVIEW",transitionId:answerEvent.eventId,
      occurredAt:answerEvent.occurredAt,actor:"user",payload:answerEvent.payload,
      nextHeadHash:answerHash,planHash:null
    })
  ]);
  const events=await repository.listEvents(taskId);
  const finalEvents=events.filter(event=>["TASK_EXPIRED","TASK_READY_FOR_REVIEW"].includes(event.eventType));
  assert.equal(finalEvents.length,1);
  const task=await db.prepare("SELECT lifecycle_status FROM core_tasks WHERE task_id=?").bind(taskId).first();
  assert.ok(["EXPIRED","READY_FOR_REVIEW"].includes(task.lifecycle_status));
  assert.equal(results.filter(result=>result.status==="rejected").length<=1,true);
});

test("model-authored clarifications containing links, contact details, digit runs or credential terms use the fixed fallback",async()=>{
  const unsafe=[
    "Visit https://example.com for details.",
    "Visit example.com for details.",
    "Email person@example.com for details.",
    "Call +27 82 123 4567 for details.",
    "Use reference number 1234.",
    "Please send your password."
  ];
  for(let index=0;index<unsafe.length;index++){
    const owner="unsafe-clarification-owner-"+index;
    const suffix="unsafe-clarification-"+index;
    const fixture=await seedIntakeInterpretation({owner,suffix,result:{
      v:1,kind:"clarify",language:"en",summary:"The user needs more information.",
      capability_id:null,clarification:unsafe[index],confidence:"high",flags:[]
    }});
    const handler=createD1IntakeHandler({
      db,taskRepository:repository,payloadSealer:fixture.sealer,activeSealKeyId:"seal-1",
      clock:{now:()=>now},idGenerator:{next:(()=>{let n=0;return()=>suffix+"-id-"+(++n);})()},
      capabilityRegistry:createCapabilityRegistry([]),enabled:"on"
    });
    assert.equal((await handler.handleOne(fixture.interpretationId)).replyKind,"model_clarification");
    const row=await db.prepare(`SELECT p.payload_id,p.owner_user_id,p.purpose,p.key_id,p.algorithm,p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
      FROM outbound_messages o JOIN protected_payloads p ON p.payload_id=o.payload_id
      WHERE o.owner_user_id=?`).bind(owner).first();
    const opened=JSON.parse(await fixture.sealer.open({
      payloadId:row.payload_id,ownerUserId:row.owner_user_id,purpose:row.purpose,keyId:row.key_id,
      algorithm:row.algorithm,nonceB64:row.nonce_b64,ciphertextB64:row.ciphertext_b64,authTagB64:row.auth_tag_b64
    }));
    assert.equal(opened.text,"I need a bit more detail. Could you tell me more about what you need?");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM core_tasks WHERE owner_user_id=?").bind(owner).first()).n,0);
  }
});



test("D1 migration 0007 preserves genuine handler-created rows and all relational protections",async()=>{
  const before=(await db.prepare("SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at FROM interpretation_handling ORDER BY interpretation_id").all()).results;
  assert.ok(before.length>=3,"prior genuine intake handler tests must have created handling rows");
  assert.ok(before.some(row=>row.task_id!==null),"preservation fixture must include a handling row linked to a real task");

  await db.prepare("DROP TRIGGER interpretation_handling_no_update").run();
  await db.prepare("DROP TRIGGER interpretation_handling_no_delete").run();
  await db.prepare("DROP INDEX idx_interpretation_handling_owner_time").run();
  await db.prepare("ALTER TABLE interpretation_handling RENAME TO interpretation_handling_pre_migration").run();
  await db.prepare(`CREATE TABLE interpretation_handling (
    interpretation_id TEXT PRIMARY KEY REFERENCES interpretations(interpretation_id),
    owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
    task_id TEXT REFERENCES core_tasks(task_id) DEFERRABLE INITIALLY DEFERRED,
    reply_kind TEXT NOT NULL CHECK(reply_kind IN (
      'recorded','waiting','clarification','model_clarification',
      'informational','unsupported','unsupported_capability','refuse'
    )),
    handled_at TEXT NOT NULL
  )`).run();
  await db.prepare(`INSERT INTO interpretation_handling
    (interpretation_id,owner_user_id,task_id,reply_kind,handled_at)
    SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at
    FROM interpretation_handling_pre_migration`).run();
  await db.prepare("DROP TABLE interpretation_handling_pre_migration").run();
  await db.prepare("CREATE INDEX idx_interpretation_handling_owner_time ON interpretation_handling(owner_user_id,handled_at)").run();
  await db.prepare("CREATE TRIGGER interpretation_handling_no_update BEFORE UPDATE ON interpretation_handling BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END").run();
  await db.prepare("CREATE TRIGGER interpretation_handling_no_delete BEFORE DELETE ON interpretation_handling BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END").run();

  // D1 keeps foreign-key enforcement enabled. Execute the migration statements
  // individually because D1 exec rejects the PRAGMA when bundled with DDL.
  await db.prepare("ALTER TABLE interpretation_handling RENAME TO interpretation_handling_v1").run();
  await db.prepare("DROP INDEX idx_interpretation_handling_owner_time").run();
  await db.prepare("DROP TRIGGER interpretation_handling_no_update").run();
  await db.prepare("DROP TRIGGER interpretation_handling_no_delete").run();
  await db.prepare(`CREATE TABLE interpretation_handling (
    interpretation_id TEXT PRIMARY KEY REFERENCES interpretations(interpretation_id),
    owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
    task_id TEXT REFERENCES core_tasks(task_id) DEFERRABLE INITIALLY DEFERRED,
    reply_kind TEXT NOT NULL CHECK(reply_kind IN (
      'recorded','waiting','clarification','model_clarification',
      'informational','unsupported','unsupported_capability','refuse',
      'coming_soon','unconfigured'
    )),
    handled_at TEXT NOT NULL
  )`).run();
  await db.prepare(`INSERT INTO interpretation_handling
    (interpretation_id,owner_user_id,task_id,reply_kind,handled_at)
    SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at
    FROM interpretation_handling_v1`).run();
  await db.prepare("DROP TABLE interpretation_handling_v1").run();
  await db.prepare("CREATE INDEX idx_interpretation_handling_owner_time ON interpretation_handling(owner_user_id, handled_at)").run();
  await db.prepare("CREATE TRIGGER interpretation_handling_no_update BEFORE UPDATE ON interpretation_handling BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END").run();
  await db.prepare("CREATE TRIGGER interpretation_handling_no_delete BEFORE DELETE ON interpretation_handling BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END").run();

  const after=(await db.prepare("SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at FROM interpretation_handling ORDER BY interpretation_id").all()).results;
  assert.deepEqual(after,before,"the migration must preserve every handler-created audit row exactly");
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results,[]);
  assert.ok((await db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_interpretation_handling_owner_time'").first()));
  assert.ok((await db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_update'").first()));
  assert.ok((await db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_delete'").first()));
  await assert.rejects(db.prepare("UPDATE interpretation_handling SET reply_kind='refuse' WHERE interpretation_id=?").bind(before[0].interpretation_id).run(),/immutable/);
  await assert.rejects(db.prepare("DELETE FROM interpretation_handling WHERE interpretation_id=?").bind(before[0].interpretation_id).run(),/immutable/);

  const fkFixture=await seedIntakeInterpretation({owner:"migration-0007-fk-owner",suffix:"migration-0007-fk",result:{
    v:1,kind:"informational",language:"en",summary:"Migration foreign key test.",
    capability_id:null,clarification:null,confidence:"high",flags:[]
  }});
  await assert.rejects(db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,'unknown_kind',?)")
    .bind(fkFixture.interpretationId,"migration-0007-fk-owner",now).run(),/CHECK constraint failed/);
  await assert.rejects(db.prepare("INSERT INTO interpretation_handling(interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,'informational',?)")
    .bind(fkFixture.interpretationId,"missing-migration-owner",now).run(),/FOREIGN KEY constraint failed/);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results,[]);
});

test("real D1 intake persists all ten reply kinds and creates no tasks for coming_soon or unconfigured",async()=>{
  const available=fixturePack("fixture.available","available service");
  const comingSoonPack={...fixturePack("fixture.coming","coming soon service"),status:"coming_soon"};
  const unconfigured={...fixturePack("fixture.unconfigured","unconfigured service"),status:"unconfigured"};
  const mismatch=fixturePack("fixture.other","other service");
  const packs=new Map([[available.capability_id,available],[comingSoonPack.capability_id,comingSoonPack],
    [unconfigured.capability_id,unconfigured],[mismatch.capability_id,mismatch]]);
  const registry={
    get(id){return id==="fixture.mismatch"?mismatch:(packs.get(id)||null);},
    list(){return [...packs.values()];}
  };
  async function handle(owner,suffix,result){
    const {expectedReply,...interpretation}=result;
    const fixture=await seedIntakeInterpretation({owner,suffix,result:{
      v:1,language:"en",summary:"A valid test interpretation.",confidence:"high",flags:[],
      capability_id:null,clarification:null,...interpretation
    }});
    const handler=createD1IntakeHandler({
      db,taskRepository:repository,payloadSealer:fixture.sealer,activeSealKeyId:"seal-1",
      clock:{now:()=>now},idGenerator:{next:(()=>{let n=0;return()=>suffix+"-id-"+(++n);})()},
      capabilityRegistry:registry,enabled:"on"
    });
    const resultFromHandler=await handler.handleOne(fixture.interpretationId);
    const handling=await db.prepare("SELECT task_id,reply_kind FROM interpretation_handling WHERE interpretation_id=?")
      .bind(fixture.interpretationId).first();
    const outbound=await db.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE owner_user_id=? AND idempotency_key=?")
      .bind(owner,"intake:"+fixture.interpretationId+":reply").first();
    assert.equal(outbound.n,1,suffix+" must create exactly one outbound row");
    assert.equal(handling.reply_kind,expectedReply,suffix+" persisted reply kind");
    assert.equal(resultFromHandler.replyKind,expectedReply,suffix+" returned reply kind");
    return {fixture,handling};
  }

  const recorded=await handle("reply-kind-recorded","reply-kind-recorded",{
    kind:"propose",capability_id:"fixture.available",expectedReply:"recorded"
  });
  const clarification=await handle("reply-kind-clarification","reply-kind-clarification",{
    kind:"clarify",capability_id:"fixture.available",clarification:"Which suburb?",expectedReply:"clarification"
  });
  const waiting=await handle("reply-kind-clarification","reply-kind-waiting",{
    kind:"clarify",capability_id:"fixture.available",clarification:"What delivery address?",expectedReply:"waiting"
  });
  assert.equal(waiting.handling.task_id,clarification.handling.task_id,"waiting must reference the existing clarification task");

  const modelClarification=await handle("reply-kind-model-clarification","reply-kind-model-clarification",{
    kind:"clarify",capability_id:null,clarification:"Could you explain?",expectedReply:"model_clarification"
  });
  const informational=await handle("reply-kind-informational","reply-kind-informational",{
    kind:"informational",expectedReply:"informational"
  });
  const unsupported=await handle("reply-kind-unsupported","reply-kind-unsupported",{
    kind:"unsupported",expectedReply:"unsupported"
  });
  const unsupportedCapability=await handle("reply-kind-unsupported-capability","reply-kind-unsupported-capability",{
    kind:"propose",capability_id:"fixture.mismatch",expectedReply:"unsupported_capability"
  });
  const refuse=await handle("reply-kind-refuse","reply-kind-refuse",{
    kind:"refuse",expectedReply:"refuse"
  });
  const comingSoon=await handle("reply-kind-coming-soon","reply-kind-coming-soon",{
    kind:"propose",capability_id:"fixture.coming",expectedReply:"coming_soon"
  });
  const unconfiguredResult=await handle("reply-kind-unconfigured","reply-kind-unconfigured",{
    kind:"propose",capability_id:"fixture.unconfigured",expectedReply:"unconfigured"
  });

  assert.equal((await db.prepare("SELECT lifecycle_status FROM core_tasks WHERE owner_user_id=?").bind("reply-kind-recorded").first()).lifecycle_status,"RECEIVED");
  assert.equal((await db.prepare("SELECT lifecycle_status FROM core_tasks WHERE owner_user_id=?").bind("reply-kind-clarification").first()).lifecycle_status,"CLARIFYING");
  for(const owner of ["reply-kind-model-clarification","reply-kind-informational","reply-kind-unsupported",
    "reply-kind-unsupported-capability","reply-kind-refuse","reply-kind-coming-soon","reply-kind-unconfigured"]){
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM core_tasks WHERE owner_user_id=?").bind(owner).first()).n,0,
      owner+" must not create a task");
  }
  for(const row of [recorded,clarification,waiting,modelClarification,informational,unsupported,
    unsupportedCapability,refuse,comingSoon,unconfiguredResult]) assert.ok(row.handling.reply_kind);
});


