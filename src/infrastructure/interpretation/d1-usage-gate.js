import {
  INTERPRETATION_MODEL_ROLES, MIN_INTERPRETATION_INPUT_TOKENS,
  MIN_INTERPRETATION_OUTPUT_TOKENS, STALE_RESERVATION_AGE_MS,
  UNCERTAIN_COST_SETTLEMENT_MS
} from "../../core/usage/cost-constants.js";

const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const stamp = value => new Date(value).toISOString();
const validStamp = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const deny = reason => Object.freeze({allowed:false,reason});
const RESERVE_RETRY = Symbol("usage-reserve-retry");

function monthPeriod(now, offset) {
  const shifted=new Date(Date.parse(now)+offset*60000);
  return {
    start:stamp(Date.UTC(shifted.getUTCFullYear(),shifted.getUTCMonth(),1)-offset*60000),
    end:stamp(Date.UTC(shifted.getUTCFullYear(),shifted.getUTCMonth()+1,1)-offset*60000)
  };
}
function utcWindows(now) {
  const d=new Date(now);
  return {
    day:stamp(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())),
    month:stamp(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1))
  };
}
function actualCostExpression() {
  return `(SELECT COALESCE(SUM(CASE a.model_role
    WHEN 'primary' THEN r.est_primary_micro_zar
    WHEN 'primary_retry' THEN r.est_retry_micro_zar
    WHEN 'fallback' THEN r.est_fallback_micro_zar ELSE 0 END),0)
    FROM usage_reservations r JOIN interpretation_attempts a ON a.job_id=r.job_id
    WHERE r.reservation_id=? AND a.attempted_at>=r.created_at
      AND a.model_role IN ('primary','primary_retry','fallback'))`;
}

export function isUsageSettlementSentinelError(error) {
  const seen=new Set();
  let current=error;
  while(current!==null && current!==undefined) {
    if(typeof current==="string") {
      if(/CHECK constraint failed:\s*x\s*=\s*0/i.test(current)) return true;
      break;
    }
    if((typeof current!=="object" && typeof current!=="function") || seen.has(current)) break;
    seen.add(current);
    if(/CHECK constraint failed:\s*x\s*=\s*0/i.test(String(current.message??""))) return true;
    current=current.cause;
  }
  return false;
}

export function createD1UsageGate({
  db,clock,idGenerator,outboxRepository=null,payloadSealer=null,
  activeSealKeyId=null,warningsEnabled="off"
}) {
  if(!db?.prepare || typeof db.batch!=="function" ||
    typeof clock?.now!=="function" || typeof idGenerator?.next!=="function") {
    throw new TypeError("D1, clock and ID generator are required for UsageGate");
  }
  const now=()=>{
    const value=clock.now();
    if(!validStamp(value)) throw new TypeError("Invalid UsageGate clock");
    return stamp(value);
  };
  const readReservation=async id=>{
    const row=await db.prepare(`SELECT reservation_id,user_id,job_id,generation,period_id,op_type,
      weight_version,weight_milli,est_primary_micro_zar,est_retry_micro_zar,
      est_fallback_micro_zar,est_cost_micro_zar,status,created_at
      FROM usage_reservations WHERE reservation_id=?`).bind(id).first();
    if(!row) return null;
    return Object.freeze({
      reservationId:row.reservation_id,userId:row.user_id,jobId:row.job_id,
      generation:Number(row.generation),periodId:row.period_id,opType:row.op_type,
      weightVersion:row.weight_version,weightMilli:Number(row.weight_milli),
      estPrimaryMicroZar:Number(row.est_primary_micro_zar),
      estRetryMicroZar:Number(row.est_retry_micro_zar),
      estFallbackMicroZar:Number(row.est_fallback_micro_zar),
      estCostMicroZar:Number(row.est_cost_micro_zar),status:row.status,createdAt:row.created_at
    });
  };
  const allowed=async id=>{const reservation=await readReservation(id);return reservation?.status==="HELD"?Object.freeze({allowed:true,...reservation}):deny("GATE_DENIED");};
  const reservationGuard=reservation=>({
    sql:`EXISTS(SELECT 1 FROM usage_reservations r
      JOIN interpretation_jobs j ON j.job_id=r.job_id
      WHERE r.reservation_id=? AND r.status='HELD'
        AND r.generation=j.generation AND j.current_reservation_id=r.reservation_id)`,
    params:[reservation.reservationId]
  });

  function releaseBranch(reservation,kind,at) {
    const id=reservation.reservationId;
    const branch=kind==="SAFE"
      ? "(j.status='PENDING' OR j.status='FAILED_FINAL') AND j.generation=r.generation AND j.current_reservation_id IS NULL"
      : kind==="KNOWN"
        ? "j.status IN ('FAILED_FINAL','DONE') AND j.generation=r.generation AND j.current_reservation_id=r.reservation_id"
        : "((j.status='RUNNING' AND j.current_reservation_id=r.reservation_id AND j.lease_expires_at<=?) OR j.generation>r.generation)";
    const lease=kind==="UNCERTAIN"?[at]:[];
    const guard="EXISTS(SELECT 1 FROM usage_reservations r JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD' JOIN interpretation_jobs j ON j.job_id=r.job_id WHERE r.reservation_id=? AND r.status='HELD' AND "+branch+")";
    const finalGuard="EXISTS(SELECT 1 FROM usage_reservations r JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD' JOIN interpretation_jobs j ON j.job_id=r.job_id WHERE r.reservation_id=? AND r.status=? AND "+branch+")";
    const cost=kind==="KNOWN"?actualCostExpression():"0";
    const cp=kind==="KNOWN"?[id]:[];
    const status=kind==="UNCERTAIN"?"UNCERTAIN":"RELEASED";
    const reservedCost=kind==="UNCERTAIN"?"0":"(SELECT est_cost_micro_zar FROM usage_reservations WHERE reservation_id=?)";
    const ledgerKind=kind==="UNCERTAIN"?"HOLD_UNCERTAIN":"RELEASE";
    return [
      db.prepare("UPDATE usage_periods SET reserved_milli=reserved_milli-(SELECT weight_milli FROM usage_reservations WHERE reservation_id=?) WHERE period_id=(SELECT period_id FROM usage_reservations WHERE reservation_id=?) AND reserved_milli>=(SELECT weight_milli FROM usage_reservations WHERE reservation_id=?) AND "+guard)
        .bind(id,id,id,id,...lease),
      db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-"+reservedCost+", actual_cost_micro_zar=actual_cost_micro_zar+"+cost+" WHERE kind='day' AND window_start=(SELECT strftime('%Y-%m-%dT00:00:00.000Z',created_at) FROM usage_reservations WHERE reservation_id=?) AND reserved_cost_micro_zar>=(SELECT est_cost_micro_zar FROM usage_reservations WHERE reservation_id=?) AND "+guard)
        .bind(...(kind==="UNCERTAIN"?[]:[id]),...cp,id,id,id,...lease),
      db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-"+reservedCost+", actual_cost_micro_zar=actual_cost_micro_zar+"+cost+" WHERE kind='month' AND window_start=(SELECT strftime('%Y-%m-01T00:00:00.000Z',created_at) FROM usage_reservations WHERE reservation_id=?) AND reserved_cost_micro_zar>=(SELECT est_cost_micro_zar FROM usage_reservations WHERE reservation_id=?) AND "+guard)
        .bind(...(kind==="UNCERTAIN"?[]:[id]),...cp,id,id,id,...lease),
      db.prepare("INSERT INTO usage_ledger (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at) SELECT ?,r.reservation_id,r.generation,r.user_id,r.period_id,?,r.weight_milli,r.op_type,"+cost+",?,? FROM usage_reservations r WHERE r.reservation_id=? AND r.status='HELD' AND "+guard)
        .bind(idGenerator.next(),ledgerKind,...cp,kind.toLowerCase()+":"+id,at,id,id,...lease),
      db.prepare("UPDATE usage_reservations SET status=?,updated_at=? WHERE reservation_id=? AND status='HELD' AND "+guard)
        .bind(status,at,id,id,...lease),
      db.prepare("UPDATE usage_reservation_allocations SET status='RELEASED' WHERE reservation_id=? AND status='HELD' AND "+finalGuard)
        .bind(id,id,status,...lease)
    ];
  };

  async function sendWarnings(at) {
    if(warningsEnabled!=="on" || !outboxRepository?.enqueue ||
      !payloadSealer?.seal || !activeSealKeyId) return 0;
    const rows=await db.prepare(`SELECT p.period_id,p.user_id,w.threshold_pct,c.conversation_id
      FROM usage_periods p JOIN usage_policy_warnings w ON w.policy_version_id=p.policy_version_id
      JOIN conversations c ON c.owner_user_id=p.user_id AND c.status='active'
      WHERE p.included_milli>0 AND p.used_milli*100>=p.included_milli*w.threshold_pct
      AND w.threshold_pct IN (80,100) ORDER BY p.period_start,p.user_id,w.threshold_pct LIMIT 100`).all();
    let count=0;
    for(const row of rows.results||[]) {
      const key="warn:"+row.period_id+":"+row.threshold_pct;
      await db.prepare("INSERT OR IGNORE INTO usage_warnings_sent(period_id,threshold_pct,created_at) VALUES(?,?,?)")
        .bind(row.period_id,row.threshold_pct,at).run();
      const text=row.threshold_pct===80
        ? "You have used 80% of your free monthly interpretations."
        : "You have used all of your free monthly interpretations for this month.";
      const payloadId=idGenerator.next();
      const sealed=await payloadSealer.seal({
        ownerUserId:row.user_id,payloadId,purpose:"whatsapp-outbound",
        plaintext:JSON.stringify({v:1,text}),keyId:activeSealKeyId
      });
      const result=await outboxRepository.enqueue({
        message:{outboundMessageId:idGenerator.next(),conversationId:row.conversation_id,
          ownerUserId:row.user_id,payloadId,deliveryClass:"session",idempotencyKey:key,createdAt:at},
        sealed
      });
      if(result?.queued) count++;
    }
    return count;
  }

  return Object.freeze({
    async reserve(args) {
      const {jobId,generation,ownerUserId,idempotencyKey}=args||{};
      const retryCount=Number(args?.[RESERVE_RETRY]||0);
      try {
        const at=now();
        if(typeof jobId!=="string" || !jobId || typeof ownerUserId!=="string" || !ownerUserId ||
          !Number.isSafeInteger(generation) || generation<0 ||
          idempotencyKey!=="interp:"+jobId+":"+generation) return deny("GATE_DENIED");
        const prior=await db.prepare("SELECT reservation_id,status,user_id,job_id,generation FROM usage_reservations WHERE idempotency_key=?")
          .bind(idempotencyKey).first();
        if(prior) return prior.user_id!==ownerUserId || prior.job_id!==jobId || Number(prior.generation)!==generation || prior.status!=="HELD" ? deny("GATE_DENIED") : await allowed(prior.reservation_id);
        const policy=await db.prepare(`SELECT policy_version_id,included_milli,period_utc_offset_minutes
          FROM usage_policy_versions WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1`).bind(at).first();
        const weight=await db.prepare(`SELECT weight_milli,effective_from FROM operation_weights
          WHERE op_type='interpretation_text' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1`).bind(at).first();
        const localWeight=await db.prepare(`SELECT weight_milli FROM operation_weights
          WHERE op_type='local_result' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1`).bind(at).first();
        const boundRows=await db.prepare(`SELECT b.model_role,b.max_input_tokens,b.max_output_tokens,
          b.worst_case_cost_micro_zar,b.currency FROM operation_cost_bounds b
          WHERE b.op_type='interpretation_text' AND b.effective_from=(
            SELECT MAX(x.effective_from) FROM operation_cost_bounds x
            WHERE x.op_type=b.op_type AND x.model_role=b.model_role AND x.effective_from<=?)`).bind(at).all();
        const limitRows=await db.prepare(`SELECT p.kind,p.limit_cost_micro_zar,p.currency FROM platform_limits p
          WHERE p.effective_from=(SELECT MAX(x.effective_from) FROM platform_limits x
            WHERE x.kind=p.kind AND x.effective_from<=?)`).bind(at).all();
        if(!policy || !weight || !localWeight) return deny("COST_BOUND_UNAVAILABLE");
        if(Number(localWeight.weight_milli)!==0) return deny("COST_BOUND_INVALID");
        const byRole=new Map((boundRows.results||[]).map(row=>[row.model_role,row]));
        if(INTERPRETATION_MODEL_ROLES.some(role=>!byRole.has(role))) return deny("COST_BOUND_UNAVAILABLE");
        for(const role of INTERPRETATION_MODEL_ROLES) {
          const row=byRole.get(role);
          if(row.currency!=="ZAR" || Number(row.max_input_tokens)<MIN_INTERPRETATION_INPUT_TOKENS ||
            Number(row.max_output_tokens)<MIN_INTERPRETATION_OUTPUT_TOKENS ||
            !Number.isSafeInteger(Number(row.worst_case_cost_micro_zar)) ||
            Number(row.worst_case_cost_micro_zar)<0) return deny("COST_BOUND_INVALID");
        }
        const limitMap=new Map((limitRows.results||[]).map(row=>[row.kind,row]));
        if(!limitMap.has("day") || !limitMap.has("month")) return deny("COST_BOUND_UNAVAILABLE");
        for(const kind of ["day","month"]) if(limitMap.get(kind).currency!=="ZAR" ||
          !Number.isSafeInteger(Number(limitMap.get(kind).limit_cost_micro_zar)) ||
          Number(limitMap.get(kind).limit_cost_micro_zar)<0) return deny("COST_BOUND_INVALID");
        const costs=Object.fromEntries(INTERPRETATION_MODEL_ROLES.map(role=>[role,Number(byRole.get(role).worst_case_cost_micro_zar)]));
        const total=costs.primary+costs.primary_retry+costs.fallback;
        if(!Number.isSafeInteger(total)) return deny("COST_BOUND_INVALID");
        const period=monthPeriod(at,Number(policy.period_utc_offset_minutes)),win=utcWindows(at);
        const candidatePeriod=idGenerator.next();
        await db.prepare(`INSERT OR IGNORE INTO usage_periods
          (period_id,user_id,period_start,period_end,policy_version_id,included_milli,used_milli,reserved_milli)
          VALUES(?,?,?,?,?,?,0,0)`).bind(candidatePeriod,ownerUserId,period.start,period.end,
            policy.policy_version_id,Number(policy.included_milli)).run();
        const p=await db.prepare("SELECT period_id FROM usage_periods WHERE user_id=? AND period_start=?")
          .bind(ownerUserId,period.start).first();
        if(!p) return deny("GATE_DENIED");
        for(const [kind,start] of [["day",win.day],["month",win.month]]) {
          await db.prepare("INSERT OR IGNORE INTO platform_cost_windows(kind,window_start) VALUES(?,?)")
            .bind(kind,start).run();
        }
        const dayLimit=Number(limitMap.get("day").limit_cost_micro_zar);
        const monthLimit=Number(limitMap.get("month").limit_cost_micro_zar);
        const reservationId=idGenerator.next(),allocationId=idGenerator.next();
        try {
          const result=await db.batch([
            db.prepare(`INSERT INTO usage_reservations
              (reservation_id,user_id,job_id,generation,period_id,op_type,idempotency_key,weight_version,weight_milli,
               est_primary_micro_zar,est_retry_micro_zar,est_fallback_micro_zar,est_cost_micro_zar,status,created_at,updated_at)
              VALUES(?,?,?,?,?,'interpretation_text',?,?,?,?,?,?,?,'HELD',?,?)`)
              .bind(reservationId,ownerUserId,jobId,generation,p.period_id,idempotencyKey,weight.effective_from,
                Number(weight.weight_milli),costs.primary,costs.primary_retry,costs.fallback,total,at,at),
            db.prepare(`INSERT INTO usage_reservation_allocations
              (allocation_id,reservation_id,period_id,units_milli,status)
              SELECT ?,?,?,?,'HELD'
              WHERE EXISTS(SELECT 1 FROM interpretation_jobs WHERE job_id=? AND owner_user_id=?
                AND generation=? AND status='PENDING')
              AND EXISTS(SELECT 1 FROM usage_periods WHERE period_id=?
                AND included_milli-used_milli-reserved_milli>=?)
              AND EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='day' AND window_start=?
                AND actual_cost_micro_zar+reserved_cost_micro_zar+?<=?)
              AND EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='month' AND window_start=?
                AND actual_cost_micro_zar+reserved_cost_micro_zar+?<=?)`)
              .bind(allocationId,reservationId,p.period_id,Number(weight.weight_milli),jobId,ownerUserId,
                generation,p.period_id,Number(weight.weight_milli),win.day,total,dayLimit,win.month,total,monthLimit),
            db.prepare(`UPDATE usage_periods SET reserved_milli=reserved_milli+?
              WHERE period_id=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(Number(weight.weight_milli),p.period_id,reservationId),
            db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar+?
              WHERE kind='day' AND window_start=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(total,win.day,reservationId),
            db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar+?
              WHERE kind='month' AND window_start=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(total,win.month,reservationId),
            db.prepare(`INSERT INTO usage_ledger
              (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
              SELECT ?,reservation_id,generation,user_id,period_id,'RESERVE',weight_milli,op_type,est_cost_micro_zar,?,?
              FROM usage_reservations WHERE reservation_id=?
                AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(idGenerator.next(),"reserve:"+reservationId,at,reservationId,reservationId),
            db.prepare("INSERT INTO usage_abort(x) SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')")
              .bind(reservationId)
          ]);
          if(result.length!==7 || changes(result[1])!==1) throw new Error("Reservation allocation failed");
          return await allowed(reservationId);
        } catch {
          const same=await db.prepare("SELECT reservation_id,status,user_id,job_id,generation FROM usage_reservations WHERE idempotency_key=?")
            .bind(idempotencyKey).first();
          if(same?.status==="HELD" && same.user_id===ownerUserId && same.job_id===jobId && Number(same.generation)===generation) return await allowed(same.reservation_id);
          const job=await db.prepare("SELECT generation,status FROM interpretation_jobs WHERE job_id=? AND owner_user_id=?")
            .bind(jobId,ownerUserId).first();
          if(!job || Number(job.generation)!==generation || job.status!=="PENDING") return deny("STALE_GENERATION");
          const pState=await db.prepare("SELECT included_milli-used_milli-reserved_milli AS remaining FROM usage_periods WHERE period_id=?").bind(p.period_id).first();
          if(Number(pState?.remaining??-1)<Number(weight.weight_milli)) return deny("ALLOWANCE_EXHAUSTED");
          const d=await db.prepare("SELECT actual_cost_micro_zar+reserved_cost_micro_zar AS total FROM platform_cost_windows WHERE kind='day' AND window_start=?").bind(win.day).first();
          const m=await db.prepare("SELECT actual_cost_micro_zar+reserved_cost_micro_zar AS total FROM platform_cost_windows WHERE kind='month' AND window_start=?").bind(win.month).first();
          if(Number(d?.total??0)+total>dayLimit || Number(m?.total??0)+total>monthLimit) return deny("COST_CEILING_REACHED");
          if(retryCount===0) return await this.reserve({...args,[RESERVE_RETRY]:1});
          return deny("USAGE_GATE_UNAVAILABLE");
        }
      } catch { return deny("USAGE_GATE_UNAVAILABLE"); }
    },

    reservationGuard,

    prepareCommit(reservation,opType) {
      if(!reservation?.reservationId) throw new TypeError("Invalid reservation");
      const id=reservation.reservationId,win=utcWindows(reservation.createdAt),actual=actualCostExpression();
      const held=`EXISTS(SELECT 1 FROM usage_reservations r
        JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD'
        JOIN interpretation_jobs j ON j.job_id=r.job_id
        WHERE r.reservation_id=? AND r.status='HELD' AND r.generation=j.generation
          AND j.current_reservation_id=r.reservation_id AND j.status='DONE')`;
      const committed=`EXISTS(SELECT 1 FROM usage_reservations r
        JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD'
        JOIN interpretation_jobs j ON j.job_id=r.job_id
        WHERE r.reservation_id=? AND r.status='COMMITTED' AND r.generation=j.generation
          AND j.current_reservation_id=r.reservation_id AND j.status='DONE')`;
      const used=opType==="local_result"?0:Number(reservation.weightMilli);
      return [
        db.prepare(`UPDATE usage_periods SET reserved_milli=reserved_milli-?,used_milli=used_milli+?
          WHERE period_id=? AND reserved_milli>=? AND ${held}`)
          .bind(reservation.weightMilli,used,reservation.periodId,reservation.weightMilli,id),
        db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
          actual_cost_micro_zar=actual_cost_micro_zar+${actual}
          WHERE kind='day' AND window_start=? AND reserved_cost_micro_zar>=? AND ${held}`)
          .bind(reservation.estCostMicroZar,id,win.day,reservation.estCostMicroZar,id),
        db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
          actual_cost_micro_zar=actual_cost_micro_zar+${actual}
          WHERE kind='month' AND window_start=? AND reserved_cost_micro_zar>=? AND ${held}`)
          .bind(reservation.estCostMicroZar,id,win.month,reservation.estCostMicroZar,id),
        db.prepare(`INSERT INTO usage_ledger
          (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
          SELECT ?,r.reservation_id,r.generation,r.user_id,r.period_id,'COMMIT',?,r.op_type,${actual},?,?
          FROM usage_reservations r WHERE r.reservation_id=? AND r.status='HELD' AND ${held}`)
          .bind(idGenerator.next(),used,id,"commit:"+id,now(),id,id),
        db.prepare(`UPDATE usage_reservations SET status='COMMITTED',updated_at=?
          WHERE reservation_id=? AND status='HELD' AND ${held}`).bind(now(),id,id),
        db.prepare(`UPDATE usage_reservation_allocations SET status='COMMITTED'
          WHERE reservation_id=? AND status='HELD' AND ${committed}`).bind(id,id)
      ];
    },

    prepareRelease(reservation) {
      if(!reservation?.reservationId) return [];
      const at=now();
      return [
        ...releaseBranch(reservation,"SAFE",at),
        ...releaseBranch(reservation,"KNOWN",at),
        ...releaseBranch(reservation,"UNCERTAIN",at)
      ];
    },

    async sweep() {
      const at=now(),stale=stamp(Date.parse(at)-STALE_RESERVATION_AGE_MS);
      const old=stamp(Date.parse(at)-UNCERTAIN_COST_SETTLEMENT_MS);
      const candidates=await db.prepare(`SELECT r.reservation_id FROM usage_reservations r
        JOIN interpretation_jobs j ON j.job_id=r.job_id
        WHERE r.status='HELD' AND r.created_at<=? AND
          (j.status IN ('PENDING','FAILED_FINAL') AND j.current_reservation_id IS NULL OR (j.status='RUNNING' AND j.lease_expires_at<=?) OR j.generation>r.generation)
        ORDER BY r.created_at LIMIT 100`).bind(stale,at).all();
      let expired=0;
      for(const row of candidates.results||[]) {
        const reservation=await readReservation(row.reservation_id);
        if(!reservation) continue;
        const results=await db.batch(this.prepareRelease(reservation));
        if(results.some(item=>changes(item)>0)) expired++;
      }
      const reconciliations=await db.prepare(`SELECT r.reservation_id,r.est_cost_micro_zar,r.created_at,c.reconciled_actual_micro_zar
        FROM usage_reservations r JOIN usage_cost_reconciliations c ON c.reservation_id=r.reservation_id
        WHERE r.status='UNCERTAIN' LIMIT 100`).all();
      let reconciled=0,skipped=0,settleRaceSkipped=0,settleBlocked=0;
      for(const row of reconciliations.results||[]) {
        const win=utcWindows(row.created_at);
        let results;
        try {
          results=await db.batch([
            db.prepare(`INSERT INTO usage_abort(x) SELECT 1 WHERE
              NOT EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')
              OR NOT EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='day' AND window_start=? AND reserved_cost_micro_zar>=?)
              OR NOT EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='month' AND window_start=? AND reserved_cost_micro_zar>=?)`)
              .bind(row.reservation_id,win.day,row.est_cost_micro_zar,win.month,row.est_cost_micro_zar),
            db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
            actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='day' AND window_start=?
            AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')`)
            .bind(row.est_cost_micro_zar,row.reconciled_actual_micro_zar,win.day,row.est_cost_micro_zar,row.reservation_id),
          db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
            actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='month' AND window_start=?
            AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')`)
            .bind(row.est_cost_micro_zar,row.reconciled_actual_micro_zar,win.month,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE usage_reservations SET status='UNCERTAIN_SETTLED',updated_at=? WHERE reservation_id=? AND status='UNCERTAIN'")
            .bind(at,row.reservation_id),
          db.prepare(`INSERT INTO usage_ledger
            (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
            SELECT ?,reservation_id,generation,user_id,period_id,'COST_RECONCILED',0,op_type,?,'reconciled:'||reservation_id,?
            FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN_SETTLED'`)
            .bind(idGenerator.next(),row.reconciled_actual_micro_zar,at,row.reservation_id)
          ]);
        } catch(error) {
          if(!isUsageSettlementSentinelError(error)) throw error;
          const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
            .bind(row.reservation_id).first();
          if(reservation?.status==="UNCERTAIN_SETTLED") settleRaceSkipped++;
          else settleBlocked++;
          skipped++;
          continue;
        }
        if(results.length!==5 || results.slice(1).some(item=>changes(item)!==1)) throw new Error("Usage cost reconciliation batch did not apply every guarded statement");
        reconciled++;
      }
      const pending=await db.prepare(`SELECT reservation_id,est_cost_micro_zar,created_at
        FROM usage_reservations WHERE status='UNCERTAIN' AND updated_at<=? LIMIT 100`).bind(old).all();
      let settled=0;
      for(const row of pending.results||[]) {
        const win=utcWindows(row.created_at);
        let results;
        try {
          results=await db.batch([
            db.prepare(`INSERT INTO usage_abort(x) SELECT 1 WHERE
              NOT EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')
              OR NOT EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='day' AND window_start=? AND reserved_cost_micro_zar>=?)
              OR NOT EXISTS(SELECT 1 FROM platform_cost_windows WHERE kind='month' AND window_start=? AND reserved_cost_micro_zar>=?)`)
              .bind(row.reservation_id,win.day,row.est_cost_micro_zar,win.month,row.est_cost_micro_zar),
            db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='day' AND window_start=? AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')")
            .bind(row.est_cost_micro_zar,row.est_cost_micro_zar,win.day,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='month' AND window_start=? AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')")
            .bind(row.est_cost_micro_zar,row.est_cost_micro_zar,win.month,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE usage_reservations SET status='UNCERTAIN_SETTLED',updated_at=? WHERE reservation_id=? AND status='UNCERTAIN'")
            .bind(at,row.reservation_id),
          db.prepare(`INSERT INTO usage_ledger
            (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
            SELECT ?,reservation_id,generation,user_id,period_id,'COST_SETTLED_UPPER_BOUND',0,op_type,est_cost_micro_zar,
              'upper-bound:'||reservation_id,? FROM usage_reservations
            WHERE reservation_id=? AND status='UNCERTAIN_SETTLED'`)
            .bind(idGenerator.next(),at,row.reservation_id)
          ]);
        } catch(error) {
          if(!isUsageSettlementSentinelError(error)) throw error;
          const reservation=await db.prepare("SELECT status FROM usage_reservations WHERE reservation_id=?")
            .bind(row.reservation_id).first();
          if(reservation?.status==="UNCERTAIN_SETTLED") settleRaceSkipped++;
          else settleBlocked++;
          skipped++;
          continue;
        }
        if(results.length!==5 || results.slice(1).some(item=>changes(item)!==1)) throw new Error("Usage upper-bound settlement batch did not apply every guarded statement");
        settled++;
      }
      const warnings=await sendWarnings(at);
      return Object.freeze({expired,reconciled,settled,skipped,
        settle_race_skipped:settleRaceSkipped,settle_blocked:settleBlocked,warnings});
    }
  });
}
