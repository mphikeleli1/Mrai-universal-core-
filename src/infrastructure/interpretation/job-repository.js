import { PROMPT_VERSION, PROMPT_SHA256 } from "../../core/interpretation/prompts/v1.js";
export function createD1InterpretationJobRepository(db, { clock, idGenerator, leaseMs = 120000 } = {}) {
  if (!db?.prepare || typeof clock?.now !== "function" || typeof idGenerator?.next !== "function") {
    throw new TypeError("D1, clock and ID generator are required");
  }
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1) throw new TypeError("Invalid interpretation lease");
  const effectiveLeaseMs = Math.max(120000, leaseMs);
  const nowUtc = () => {
    const value = clock.now();
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new TypeError("Invalid clock value");
    return new Date(value).toISOString();
  };
  return Object.freeze({
    async recordRunnerEvent(eventCode, recordedAt) {
      const allowed = new Set([
        "RUN_INVOKED","RUN_DISABLED","NO_PENDING_JOB","JOB_SELECTED",
        "GATE_DENIED","CLAIM_LOST","JOB_CLAIMED"
      ]);
      if (!allowed.has(eventCode)) throw new TypeError("Invalid interpretation runner diagnostic event");
      if (typeof recordedAt !== "string" || !Number.isFinite(Date.parse(recordedAt))) {
        throw new TypeError("Invalid interpretation runner diagnostic timestamp");
      }
      const timestamp = new Date(recordedAt).toISOString();
      const day = timestamp.slice(0,10);
      await db.prepare(`
        INSERT INTO interpretation_runner_daily (day_utc,event_code,event_count,updated_at)
        VALUES(?,?,1,?)
        ON CONFLICT(day_utc,event_code) DO UPDATE SET
          event_count=event_count+1,updated_at=excluded.updated_at
      `).bind(day,eventCode,timestamp).run();
    },
    async createRecentJobs({ limit = 10 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) throw new TypeError("Invalid job creation limit");
      const now = nowUtc();
      const rows = await db.prepare(`
        SELECT i.event_id, i.owner_user_id FROM inbound_events i
        LEFT JOIN interpretation_jobs j ON j.inbound_event_id = i.event_id
        WHERE i.provider_event_type='incomingMessageReceived'
          AND i.processing_status='RECEIVED_PENDING_INTERPRETATION'
          AND i.received_at >= ? AND j.job_id IS NULL
        ORDER BY i.received_at, i.event_id LIMIT ?
      `).bind(new Date(Date.parse(now)-86400000).toISOString(), limit).all();
      const items = rows.results || [];
      if (!items.length) return 0;
      await db.batch(items.map(row => db.prepare(`
        INSERT OR IGNORE INTO interpretation_jobs
          (job_id,inbound_event_id,owner_user_id,status,created_at,updated_at)
        VALUES(?,?,?,'PENDING',?,?)
      `).bind(idGenerator.next(), row.event_id, row.owner_user_id, now, now)));
      return items.length;
    },
    async findNextPending({ excluded = [] } = {}) {
      if (!Array.isArray(excluded) || excluded.length > 10 ||
          excluded.some(item => !item || typeof item.jobId !== "string" ||
            !Number.isSafeInteger(item.generation) || item.generation < 0)) {
        throw new TypeError("Invalid excluded interpretation jobs");
      }
      const now = nowUtc();
      const exclusionSql = excluded.map(() => "AND NOT (j.job_id=? AND j.generation=?)").join("\n          ");
      const bindings = [now, now, ...excluded.flatMap(item => [item.jobId, item.generation])];
      return await db.prepare(`
        SELECT j.job_id,j.owner_user_id,j.generation,j.inbound_event_id,j.attempt_count,
          i.conversation_id
        FROM interpretation_jobs j
        JOIN inbound_events i ON i.event_id=j.inbound_event_id
          AND i.owner_user_id=j.owner_user_id
        WHERE j.status='PENDING' AND j.created_at <= ?
          AND (SELECT COUNT(*) FROM interpretation_attempts a
            JOIN interpretation_jobs owner_job ON owner_job.job_id=a.job_id
            WHERE owner_job.owner_user_id=j.owner_user_id
              AND a.model_role='primary' AND substr(a.attempted_at,1,10)=substr(?,1,10)) < 200
          ${exclusionSql}
        ORDER BY j.created_at,j.job_id LIMIT 1
      `).bind(...bindings).first();
    },
    async failPendingFinal({ candidate, reason }) {
      if (!candidate || typeof candidate.job_id !== "string" ||
          !Number.isSafeInteger(candidate.generation) || !Number.isSafeInteger(candidate.attempt_count) ||
          typeof reason !== "string" || !reason) throw new TypeError("Invalid pending job failure");
      const now=nowUtc();
      const attemptNumber=candidate.attempt_count+1;
      const marker="unclaimed:"+candidate.job_id+":"+candidate.generation;
      const results=await db.batch([
        db.prepare(`UPDATE interpretation_jobs SET status='FAILED_FINAL',attempt_count=attempt_count+1,
          updated_at=?,version=version+1
          WHERE job_id=? AND status='PENDING' AND generation=? AND attempt_count=?
            AND current_reservation_id IS NULL`)
          .bind(now,candidate.job_id,candidate.generation,candidate.attempt_count),
        db.prepare(`INSERT INTO interpretation_attempts
          (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at)
          SELECT ?,job_id,?,?,'none','none',?,?,'local',?,?
          FROM interpretation_jobs j
          WHERE j.job_id=? AND j.status='FAILED_FINAL' AND j.attempt_count=?
            AND NOT EXISTS(SELECT 1 FROM interpretation_attempts a
              WHERE a.job_id=j.job_id AND a.attempt_number=? )`)
          .bind(idGenerator.next(),attemptNumber,marker,PROMPT_VERSION,PROMPT_SHA256,reason,now,
            candidate.job_id,attemptNumber,attemptNumber)
      ]);
      const changed=results.map(item=>Number(item?.meta?.changes??item?.changes??0));
      if(changed.length===2 && changed.every(value=>value===1)) return Object.freeze({status:"failed",reason});
      if(changed.length===2 && changed.every(value=>value===0)) return Object.freeze({status:"rejected"});
      const error=new Error("AMBIGUOUS pending interpretation failure batch");
      error.code="AMBIGUOUS";
      throw error;
    },
    async listPendingFailureNotifications({limit=10}={}) {
      if(!Number.isSafeInteger(limit) || limit<1 || limit>50) throw new TypeError("Invalid failure notification limit");
      const now=nowUtc();
      const finalisedCutoff=new Date(Date.parse(now)-60*60*1000).toISOString();
      const inboundCutoff=new Date(Date.parse(now)-24*60*60*1000).toISOString();
      const rows=await db.prepare(`
        SELECT j.job_id,j.owner_user_id,i.conversation_id,
          (SELECT a.reason_code FROM interpretation_attempts a
            WHERE a.job_id=j.job_id ORDER BY a.attempt_number DESC LIMIT 1) AS reason_code
        FROM interpretation_jobs j
        JOIN inbound_events i ON i.event_id=j.inbound_event_id
          AND i.owner_user_id=j.owner_user_id
        LEFT JOIN outbound_messages o ON o.idempotency_key='jobfail:'||j.job_id
        WHERE j.status='FAILED_FINAL' AND j.updated_at>=?
          AND i.received_at>=? AND o.outbound_message_id IS NULL
        ORDER BY j.updated_at,j.job_id LIMIT ?
      `).bind(finalisedCutoff,inboundCutoff,limit).all();
      return Object.freeze((rows.results||[]).map(row=>Object.freeze(row)));
    },
    async claim({ jobId, generation, reservationId, fencingToken }) {
      const now = nowUtc();
      const leaseExpiresAt = new Date(Date.parse(now)+effectiveLeaseMs).toISOString();
      return await db.prepare(`
        UPDATE interpretation_jobs SET status='RUNNING',lease_expires_at=?,fencing_token=?,
          current_reservation_id=?,updated_at=?,version=version+1
        WHERE job_id=? AND generation=? AND status='PENDING'
          AND (SELECT COUNT(*) FROM interpretation_attempts a
            JOIN interpretation_jobs owner_job ON owner_job.job_id=a.job_id
            WHERE owner_job.owner_user_id=interpretation_jobs.owner_user_id
              AND a.model_role='primary' AND substr(a.attempted_at,1,10)=substr(?,1,10)) < 200
        RETURNING job_id,inbound_event_id,owner_user_id,status,lease_expires_at,fencing_token,
          attempt_count,generation,current_reservation_id,created_at,updated_at,version
      `).bind(leaseExpiresAt,fencingToken,reservationId,now,jobId,generation,now).first() || null;
    },
    async releaseReservation(gate, reservation, operationType="interpretation_text") {
      const statements=gate.prepareRelease(reservation, operationType);
      if (!Array.isArray(statements)) throw new TypeError("UsageGate.prepareRelease must return prepared statements");
      if (statements.length) await db.batch(statements);
    },
    async loadInbound(jobId) {
      return await db.prepare(`
        SELECT j.job_id,j.owner_user_id,j.generation,j.fencing_token,j.current_reservation_id,
          i.event_id,i.payload_id,p.owner_user_id AS payload_owner,p.purpose,p.key_id,p.algorithm,
          p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
        FROM interpretation_jobs j
        JOIN inbound_events i ON i.event_id=j.inbound_event_id
        JOIN protected_payloads p ON p.payload_id=i.payload_id
        WHERE j.job_id=? AND j.status='RUNNING' AND p.owner_user_id=j.owner_user_id
      `).bind(jobId).first();
    },
    async appendAttempt(attempt) {
      const previousCount=attempt.attemptNumber-1;
      const results=await db.batch([
        db.prepare(`
          INSERT INTO interpretation_attempts
            (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at,invalid_class,invalid_detail,invalid_sub,duration_ms)
          SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM interpretation_jobs
            WHERE job_id=? AND status='RUNNING' AND fencing_token=? AND attempt_count=?)
        `).bind(attempt.attemptId,attempt.jobId,attempt.attemptNumber,attempt.fencingToken,
          attempt.modelRole,attempt.modelId,attempt.promptVersion,attempt.promptSha256,
          attempt.outcome,attempt.reasonCode,attempt.attemptedAt,attempt.invalidClass ?? null,
          attempt.invalidDetail ?? null,attempt.invalidSub ?? null,attempt.durationMs ?? null,
          attempt.jobId,attempt.fencingToken,previousCount),
        db.prepare(`
          UPDATE interpretation_jobs SET attempt_count=attempt_count+1,updated_at=?
          WHERE job_id=? AND status='RUNNING' AND fencing_token=? AND attempt_count=?
        `).bind(attempt.attemptedAt,attempt.jobId,attempt.fencingToken,previousCount)
      ]);
      const changes=results.map(item=>Number(item?.meta?.changes ?? item?.changes ?? 0));
      if(changes.every(value=>value===0)) throw new Error("Stale interpretation attempt fence");
      if(changes.length!==2 || !changes.every(value=>value===1)){
        const error=new Error("AMBIGUOUS interpretation attempt batch");
        error.code="AMBIGUOUS";
        throw error;
      }
    },
    async complete({ job, interpretationId, payload, result, reservation, gate, operationType="interpretation_text" }) {
      const now = nowUtc();
      const guard = gate.reservationGuard(reservation);
      if (!guard || typeof guard.sql !== "string" || !guard.sql.trim() || !Array.isArray(guard.params)) {
        throw new TypeError("UsageGate.reservationGuard must return SQL and parameters");
      }
      const gateStatements = gate.prepareCommit(reservation, operationType);
      if (!Array.isArray(gateStatements)) throw new TypeError("UsageGate.prepareCommit must return prepared statements");
      const statements = [
        db.prepare(`
          UPDATE interpretation_jobs SET status='DONE',lease_expires_at=NULL,fencing_token=NULL,
            updated_at=?,version=version+1
          WHERE job_id=? AND status='RUNNING' AND fencing_token=? AND current_reservation_id=?
            AND (${guard.sql})
        `).bind(now,job.job_id,job.fencing_token,reservation.reservationId,...guard.params),
        db.prepare(`
          INSERT INTO protected_payloads
            (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
          SELECT ?,?,'interpretation-result',?,?,?,?,?,?,NULL
          WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id=? AND status='DONE')
        `).bind(payload.payloadId,payload.ownerUserId,payload.keyId,payload.algorithm,payload.nonceB64,
          payload.ciphertextB64,payload.authTagB64,now,job.job_id),
        db.prepare(`
          INSERT INTO interpretations
            (interpretation_id,job_id,owner_user_id,result_payload_id,schema_version,kind,confidence,created_at)
          SELECT ?,?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM interpretation_jobs j
            JOIN protected_payloads p ON p.payload_id=? AND p.owner_user_id=j.owner_user_id
              AND p.purpose='interpretation-result'
            WHERE j.job_id=? AND j.status='DONE')
        `).bind(interpretationId,job.job_id,job.owner_user_id,payload.payloadId,1,result.kind,result.confidence,now,payload.payloadId,job.job_id),
        ...gateStatements
      ];
      const results = await db.batch(statements);
      const changes = (results || []).map(item => Number(item?.meta?.changes ?? item?.changes ?? 0));
      if (changes.length === statements.length && changes.every(value => value === 1)) return Object.freeze({ status: "done" });
      if (changes.every(value => value === 0)) return Object.freeze({ status: "rejected" });
      const error = new Error("AMBIGUOUS interpretation completion batch");
      error.code = "AMBIGUOUS";
      throw error;
    },
    async failFinal({ job, reason, reservation, gate, operationType="interpretation_text" }) {
      const now = nowUtc();
      const current=await db.prepare(`
        SELECT attempt_count FROM interpretation_jobs
        WHERE job_id=? AND status='RUNNING' AND fencing_token=?
      `).bind(job.job_id,job.fencing_token).first();
      if(!current) return Object.freeze({status:"rejected"});
      const attemptNumber=Number(current.attempt_count)+1;
      let guard = { sql: "1=1", params: [] };
      if (reservation) {
        guard = gate.reservationGuard(reservation);
        if (!guard || typeof guard.sql !== "string" || !guard.sql.trim() || !Array.isArray(guard.params)) {
          throw new TypeError("UsageGate.reservationGuard must return SQL and parameters");
        }
      }
      const statements = [
        db.prepare(`
          UPDATE interpretation_jobs SET status='FAILED_FINAL',lease_expires_at=NULL,fencing_token=NULL,
            attempt_count=attempt_count+1,updated_at=?,version=version+1
          WHERE job_id=? AND status='RUNNING' AND fencing_token=?
            AND (? IS NULL OR current_reservation_id=?)
            AND (${guard.sql})
        `).bind(now,job.job_id,job.fencing_token,reservation?.reservationId ?? null,
          reservation?.reservationId ?? null,...guard.params),
        db.prepare(`
          INSERT INTO interpretation_attempts
            (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at)
          SELECT ?,?,?,?,'none','none',?,?,'local',?,?
          WHERE EXISTS(SELECT 1 FROM interpretation_jobs
            WHERE job_id=? AND status='FAILED_FINAL' AND attempt_count>=?)
        `).bind(idGenerator.next(),job.job_id,attemptNumber,job.fencing_token,
          PROMPT_VERSION,PROMPT_SHA256,reason,now,job.job_id,attemptNumber)
      ];
      if (reservation) {
        const release = gate.prepareRelease(reservation, operationType);
        if (!Array.isArray(release)) throw new TypeError("UsageGate.prepareRelease must return prepared statements");
        statements.push(...release);
      }
      const results = await db.batch(statements);
      const changes = (results || []).slice(0,2).map(item=>Number(item?.meta?.changes ?? item?.changes ?? 0));
      if(changes.every(value=>value===0)) return Object.freeze({status:"rejected"});
      if(changes.length!==2 || !changes.every(value=>value===1)){
        const error=new Error("AMBIGUOUS interpretation failure settlement batch");
        error.code="AMBIGUOUS";
        throw error;
      }
      return Object.freeze({status:"failed",reason});
    },
    async expireOldPending() {
      const now = nowUtc();
      const cutoff = new Date(Date.parse(now)-48*60*60*1000).toISOString();
      const rows = await db.prepare(`
        SELECT job_id,attempt_count FROM interpretation_jobs WHERE status='PENDING' AND created_at<=? LIMIT 50
      `).bind(cutoff).all();
      const expired = rows.results || [];
      let count=0;
      for(const row of expired){
        const attemptNumber=Number(row.attempt_count)+1;
        const results=await db.batch([
          db.prepare(`
            UPDATE interpretation_jobs SET status='FAILED_FINAL',attempt_count=attempt_count+1,
              updated_at=?,version=version+1
            WHERE job_id=? AND status='PENDING' AND created_at<=?
          `).bind(now,row.job_id,cutoff),
          db.prepare(`
            INSERT INTO interpretation_attempts
              (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at)
            SELECT ?,?,?,?,'none','none',?,?,'local','JOB_EXPIRED',?
            WHERE EXISTS(SELECT 1 FROM interpretation_jobs
              WHERE job_id=? AND status='FAILED_FINAL' AND attempt_count>=?)
          `).bind(idGenerator.next(),row.job_id,attemptNumber,"expiry",PROMPT_VERSION,PROMPT_SHA256,
            now,row.job_id,attemptNumber)
        ]);
        count+=Number(results?.[0]?.meta?.changes ?? results?.[0]?.changes ?? 0);
      }
      return count;
    },
    async recoverExpiredRunning({ gate }) {
      const now = nowUtc();
      const rows = await db.prepare(`
        SELECT job_id,fencing_token,current_reservation_id FROM interpretation_jobs
        WHERE status='RUNNING' AND lease_expires_at<=? LIMIT 20
      `).bind(now).all();
      let recovered = 0;
      for (const row of rows.results || []) {
        const reservation = row.current_reservation_id ? { reservationId: row.current_reservation_id } : null;
        const statements = [];
        if (reservation) {
          const release = gate.prepareRelease(reservation, "interpretation_text");
          if (!Array.isArray(release)) throw new TypeError("UsageGate.prepareRelease must return prepared statements");
          statements.push(...release);
        }
        statements.push(db.prepare(`
          UPDATE interpretation_jobs SET status='PENDING',lease_expires_at=NULL,fencing_token=NULL,
            current_reservation_id=NULL,generation=generation+1,updated_at=?,version=version+1
          WHERE job_id=? AND status='RUNNING' AND fencing_token=? AND lease_expires_at<=?
        `).bind(now,row.job_id,row.fencing_token,now));
        const results = await db.batch(statements);
        const last = results[results.length-1];
        recovered += Number(last?.meta?.changes ?? last?.changes ?? 0);
      }
      return recovered;
    }
  });
}
