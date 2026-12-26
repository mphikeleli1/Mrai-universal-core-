import {
  INTERPRETATION_MODEL_ROLES,
  MIN_INTERPRETATION_INPUT_TOKENS,
  MIN_INTERPRETATION_OUTPUT_TOKENS,
  STALE_RESERVATION_AGE_MS,
  UNCERTAIN_COST_SETTLEMENT_MS
} from "../../core/usage/cost-constants.js";

const changed = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const iso = value => new Date(value).toISOString();
const validTime = value => typeof value === "string" && Number.isFinite(Date.parse(value));

function periodBounds(now, offsetMinutes) {
  const shifted = new Date(Date.parse(now) + offsetMinutes * 60_000);
  const localStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1);
  const localEnd = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1);
  return {
    start: iso(localStart - offsetMinutes * 60_000),
    end: iso(localEnd - offsetMinutes * 60_000)
  };
}
function utcWindows(now) {
  const date = new Date(now);
  return {
    day: iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())),
    month: iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  };
}
function deny(reason) { return Object.freeze({ allowed: false, reason }); }

function actualCostSql(alias = "r") {
  return `COALESCE((SELECT SUM(CASE a.model_role
    WHEN 'primary' THEN ${alias}.est_primary_micro_zar
    WHEN 'primary_retry' THEN ${alias}.est_retry_micro_zar
    WHEN 'fallback' THEN ${alias}.est_fallback_micro_zar
    ELSE 0 END)
    FROM interpretation_attempts a
    WHERE a.job_id=${alias}.job_id AND a.attempted_at>=${alias}.created_at
      AND a.model_role IN ('primary','primary_retry','fallback')),0)`;
}

export function createD1UsageGate({
  db, clock, idGenerator, outboxRepository = null, payloadSealer = null,
  activeSealKeyId = null, warningsEnabled = "off"
}) {
  if (!db?.prepare || typeof db.batch !== "function" ||
      typeof clock?.now !== "function" || typeof idGenerator?.next !== "function") {
    throw new TypeError("D1, clock and ID generator are required for UsageGate");
  }
  const nowUtc = () => {
    const value = clock.now();
    if (!validTime(value)) throw new TypeError("UsageGate clock must return an ISO timestamp");
    return iso(value);
  };
  const readReservation = async id => {
    const row = await db.prepare(`SELECT reservation_id,user_id,job_id,generation,period_id,op_type,
      weight_version,weight_milli,est_primary_micro_zar,est_retry_micro_zar,
      est_fallback_micro_zar,est_cost_micro_zar,status,created_at
      FROM usage_reservations WHERE reservation_id=?`).bind(id).first();
    return row ? Object.freeze({
      reservationId:row.reservation_id,userId:row.user_id,jobId:row.job_id,
      generation:Number(row.generation),periodId:row.period_id,opType:row.op_type,
      weightVersion:row.weight_version,weightMilli:Number(row.weight_milli),
      estPrimaryMicroZar:Number(row.est_primary_micro_zar),
      estRetryMicroZar:Number(row.est_retry_micro_zar),
      estFallbackMicroZar:Number(row.est_fallback_micro_zar),
      estCostMicroZar:Number(row.est_cost_micro_zar),status:row.status,createdAt:row.created_at
    }) : null;
  };
  const branchGuard = (reservation, condition) => `EXISTS(
    SELECT 1 FROM usage_reservations r
    JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD'
    JOIN interpretation_jobs j ON j.job_id=r.job_id
    WHERE r.reservation_id='${reservation.reservationId.replace(/'/g,"''")}'
      AND r.status='HELD' AND r.generation=${Number(reservation.generation)}
      AND ${condition.replaceAll("$R", "r").replaceAll("$J", "j")}
  )`;
  const branchStatements = (reservation, kind, now) => {
    const rId = reservation.reservationId;
    const pId = reservation.periodId;
    const jobId = reservation.jobId;
    const gen = reservation.generation;
    const safe = `$J.status='PENDING' AND $J.generation=$R.generation AND $J.current_reservation_id IS NULL`;
    const known = `$J.status IN ('FAILED_FINAL','DONE') AND $J.generation=$R.generation AND $J.current_reservation_id=$R.reservation_id`;
    const uncertain = `(($J.status='RUNNING' AND $J.current_reservation_id=$R.reservation_id AND $J.lease_expires_at<= '${now}')
      OR $J.generation>$R.generation)`;
    const condition = kind==="SAFE" ? safe : kind==="KNOWN" ? known : uncertain;
    const guard = branchGuard(reservation,condition);
    const actual = actualCostSql("r");
    const releasedCost = kind==="UNCERTAIN" ? 0 : reservation.estCostMicroZar;
    const actualExpression = kind==="KNOWN" ? actual : "0";
    const status = kind==="SAFE" ? "RELEASED" : kind==="KNOWN" ? "RELEASED" : "UNCERTAIN";
    const ledgerKind = kind==="UNCERTAIN" ? "HOLD_UNCERTAIN" : "RELEASE";
    return [
      db.prepare(`UPDATE usage_periods SET reserved_milli=reserved_milli-?
        WHERE period_id=? AND reserved_milli>=? AND ${guard}`)
        .bind(reservation.weightMilli,pId,reservation.weightMilli),
      db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
        actual_cost_micro_zar=actual_cost_micro_zar+?
        WHERE kind='day' AND window_start=(SELECT window_start FROM usage_reservations r
          JOIN usage_periods p ON p.period_id=r.period_id WHERE r.reservation_id=?)
          AND reserved_cost_micro_zar>=? AND ${guard}`)
        .bind(releasedCost,actualExpression,rId,releasedCost),
      db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
        actual_cost_micro_zar=actual_cost_micro_zar+?
        WHERE kind='month' AND window_start=(SELECT window_start FROM usage_reservations r
          JOIN usage_periods p ON p.period_id=r.period_id WHERE r.reservation_id=?)
          AND reserved_cost_micro_zar>=? AND ${guard}`)
        .bind(releasedCost,actualExpression,rId,releasedCost),
      db.prepare(`UPDATE usage_reservation_allocations SET status='RELEASED'
        WHERE reservation_id=? AND status='HELD' AND ${guard}`).bind(rId),
      db.prepare(`UPDATE usage_reservations SET status=?,updated_at=?
        WHERE reservation_id=? AND status='HELD' AND ${guard}`).bind(status,now,rId),
      db.prepare(`INSERT INTO usage_ledger
        (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
        SELECT ?,r.reservation_id,r.generation,r.user_id,r.period_id,?,?,r.op_type,?, ?,?
        FROM usage_reservations r WHERE r.reservation_id=? AND r.status=?`)
        .bind(idGenerator.next(),ledgerKind,reservation.weightMilli,releasedCost,
          kind.toLowerCase()+":"+rId,now,rId,status)
    ];
  };

  return Object.freeze({
    async reserve({ jobId, generation, ownerUserId, idempotencyKey }) {
      try {
        const now=nowUtc();
        if (typeof jobId!=="string" || !jobId || typeof ownerUserId!=="string" || !ownerUserId ||
            !Number.isSafeInteger(generation) || generation<0 ||
            idempotencyKey!=="interp:"+jobId+":"+generation) return deny("GATE_DENIED");
        const existing=await db.prepare("SELECT reservation_id,status FROM usage_reservations WHERE idempotency_key=?")
          .bind(idempotencyKey).first();
        if (existing) return existing.status==="HELD"
          ? Object.freeze({allowed:true,reservationId:existing.reservation_id})
          : deny("GATE_DENIED");

        const policy=await db.prepare(`SELECT policy_version_id,included_milli,period_utc_offset_minutes
          FROM usage_policy_versions WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1`).bind(now).first();
        const weight=await db.prepare(`SELECT weight_milli,effective_from FROM operation_weights
          WHERE op_type='interpretation_text' AND effective_from<=? ORDER BY effective_from DESC LIMIT 1`).bind(now).first();
        const bounds=await db.prepare(`SELECT model_role,max_input_tokens,max_output_tokens,
          worst_case_cost_micro_zar,currency FROM operation_cost_bounds
          WHERE op_type='interpretation_text' AND effective_from<=?
          ORDER BY effective_from DESC`).bind(now).all();
        const limits=await db.prepare(`SELECT kind,limit_cost_micro_zar,currency FROM platform_limits
          WHERE effective_from<=? ORDER BY effective_from DESC`).bind(now).all();
        if (!policy || !weight || !bounds?.results || !limits?.results) return deny("GATE_DENIED");
        const byRole=new Map(bounds.results.map(row=>[row.model_role,row]));
        if (INTERPRETATION_MODEL_ROLES.some(role=>!byRole.has(role))) return deny("COST_BOUND_UNAVAILABLE");
        for (const role of INTERPRETATION_MODEL_ROLES) {
          const row=byRole.get(role);
          if (row.currency!=="ZAR" || Number(row.max_input_tokens)<MIN_INTERPRETATION_INPUT_TOKENS ||
              Number(row.max_output_tokens)<MIN_INTERPRETATION_OUTPUT_TOKENS ||
              !Number.isSafeInteger(Number(row.worst_case_cost_micro_zar)) ||
              Number(row.worst_case_cost_micro_zar)<0) return deny("COST_BOUND_INVALID");
        }
        const limitByKind=new Map();
        for(const row of limits.results) if(!limitByKind.has(row.kind)) limitByKind.set(row.kind,row);
        if(!limitByKind.has("day") || !limitByKind.has("month") ||
          limitByKind.get("day").currency!=="ZAR" || limitByKind.get("month").currency!=="ZAR") return deny("COST_BOUND_UNAVAILABLE");
        const dayLimit=Number(limitByKind.get("day").limit_cost_micro_zar);
        const monthLimit=Number(limitByKind.get("month").limit_cost_micro_zar);
        if(!Number.isSafeInteger(dayLimit)||dayLimit<0||!Number.isSafeInteger(monthLimit)||monthLimit<0) return deny("COST_BOUND_INVALID");
        const estimates=Object.fromEntries(INTERPRETATION_MODEL_ROLES.map(role=>[role,Number(byRole.get(role).worst_case_cost_micro_zar)]));
        const total=estimates.primary+estimates.primary_retry+estimates.fallback;
        if(!Number.isSafeInteger(total)) return deny("COST_BOUND_INVALID");
        const period=periodBounds(now,Number(policy.period_utc_offset_minutes));
        const windows=utcWindows(now);
        const periodId=idGenerator.next();
        await db.prepare(`INSERT OR IGNORE INTO usage_periods
          (period_id,user_id,period_start,period_end,policy_version_id,included_milli,used_milli,reserved_milli)
          VALUES(?,?,?,?,?,?,0,0)`).bind(periodId,ownerUserId,period.start,period.end,
            policy.policy_version_id,Number(policy.included_milli)).run();
        const storedPeriod=await db.prepare("SELECT period_id FROM usage_periods WHERE user_id=? AND period_start=?")
          .bind(ownerUserId,period.start).first();
        if(!storedPeriod) return deny("GATE_DENIED");
        for(const [kind,start] of [["day",windows.day],["month",windows.month]]) {
          await db.prepare("INSERT OR IGNORE INTO platform_cost_windows(kind,window_start,reserved_cost_micro_zar,actual_cost_micro_zar) VALUES(?,?,0,0)")
            .bind(kind,start).run();
        }
        const reservationId=idGenerator.next();
        const allocationId=idGenerator.next();
        try {
          const results=await db.batch([
            db.prepare(`INSERT INTO usage_reservations
              (reservation_id,user_id,job_id,generation,period_id,op_type,idempotency_key,weight_version,weight_milli,
               est_primary_micro_zar,est_retry_micro_zar,est_fallback_micro_zar,est_cost_micro_zar,status,created_at,updated_at)
              VALUES(?,?,?,?,?,'interpretation_text',?,?,?,?,?,?,?,'HELD',?,?)`)
              .bind(reservationId,ownerUserId,jobId,generation,storedPeriod.period_id,idempotencyKey,
                weight.effective_from,Number(weight.weight_milli),estimates.primary,estimates.primary_retry,
                estimates.fallback,total,now,now),
            db.prepare(`INSERT INTO usage_reservation_allocations
              (allocation_id,reservation_id,period_id,units_milli,status)
              SELECT ?,?,?,?,'HELD'
              WHERE EXISTS(SELECT 1 FROM interpretation_jobs j WHERE j.job_id=? AND j.owner_user_id=?
                AND j.generation=? AND j.status='PENDING')
              AND EXISTS(SELECT 1 FROM usage_periods p WHERE p.period_id=? AND
                p.included_milli-p.used_milli-p.reserved_milli>=?)
              AND EXISTS(SELECT 1 FROM platform_cost_windows w WHERE w.kind='day' AND w.window_start=?
                AND w.actual_cost_micro_zar+w.reserved_cost_micro_zar+?<=?)
              AND EXISTS(SELECT 1 FROM platform_cost_windows w WHERE w.kind='month' AND w.window_start=?
                AND w.actual_cost_micro_zar+w.reserved_cost_micro_zar+?<=?)`)
              .bind(allocationId,reservationId,storedPeriod.period_id,Number(weight.weight_milli),
                jobId,ownerUserId,generation,storedPeriod.period_id,Number(weight.weight_milli),
                windows.day,total,dayLimit,windows.month,total,monthLimit),
            db.prepare(`UPDATE usage_periods SET reserved_milli=reserved_milli+?
              WHERE period_id=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(Number(weight.weight_milli),storedPeriod.period_id,reservationId),
            db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar+?
              WHERE kind='day' AND window_start=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(total,windows.day,reservationId),
            db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar+?
              WHERE kind='month' AND window_start=? AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(total,windows.month,reservationId),
            db.prepare(`INSERT INTO usage_ledger
              (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
              SELECT ?,reservation_id,generation,user_id,period_id,'RESERVE',weight_milli,op_type,est_cost_micro_zar,?,?
              FROM usage_reservations WHERE reservation_id=?
                AND EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')`)
              .bind(idGenerator.next(),"reserve:"+reservationId,now,reservationId,reservationId),
            db.prepare("INSERT INTO usage_abort(x) SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM usage_reservation_allocations WHERE reservation_id=? AND status='HELD')")
              .bind(reservationId)
          ]);
          if(results.length!==7 || changed(results[1])!==1) throw new Error("USAGE_RESERVATION_NOT_ALLOCATED");
          return Object.freeze({allowed:true,reservationId});
        } catch (error) {
          const same=await db.prepare("SELECT reservation_id,status FROM usage_reservations WHERE idempotency_key=?").bind(idempotencyKey).first();
          if(same?.status==="HELD") return Object.freeze({allowed:true,reservationId:same.reservation_id});
          const job=await db.prepare("SELECT status,generation FROM interpretation_jobs WHERE job_id=? AND owner_user_id=?").bind(jobId,ownerUserId).first();
          if(!job || job.generation!==generation || job.status!=="PENDING") return deny("STALE_GENERATION");
          const p=await db.prepare("SELECT included_milli-used_milli-reserved_milli AS remaining FROM usage_periods WHERE period_id=?").bind(storedPeriod.period_id).first();
          if(Number(p?.remaining??-1)<Number(weight.weight_milli)) return deny("ALLOWANCE_EXHAUSTED");
          const d=await db.prepare("SELECT actual_cost_micro_zar+reserved_cost_micro_zar AS used FROM platform_cost_windows WHERE kind='day' AND window_start=?").bind(windows.day).first();
          const m=await db.prepare("SELECT actual_cost_micro_zar+reserved_cost_micro_zar AS used FROM platform_cost_windows WHERE kind='month' AND window_start=?").bind(windows.month).first();
          if(Number(d?.used??0)+total>dayLimit || Number(m?.used??0)+total>monthLimit) return deny("COST_CEILING_REACHED");
          return deny(error?.message==="USAGE_RESERVATION_NOT_ALLOCATED"?"GATE_DENIED":"GATE_DENIED");
        }
      } catch {
        return deny("GATE_DENIED");
      }
    },

    reservationGuard(reservation) {
      if(!reservation || typeof reservation.reservationId!=="string") return Object.freeze({sql:"0=1",params:[]});
      return Object.freeze({
        sql:`EXISTS(SELECT 1 FROM usage_reservations r
          JOIN interpretation_jobs j ON j.job_id=r.job_id
          WHERE r.reservation_id=? AND r.status='HELD'
            AND r.generation=j.generation AND j.current_reservation_id=r.reservation_id)`,
        params:[reservation.reservationId]
      });
    },

    prepareCommit(reservation, opType) {
      if(!reservation || typeof reservation.reservationId!=="string") throw new TypeError("Invalid usage reservation");
      const rId=reservation.reservationId, actual=actualCostSql("r");
      const guard=`EXISTS(SELECT 1 FROM usage_reservations r
        JOIN usage_reservation_allocations a ON a.reservation_id=r.reservation_id AND a.status='HELD'
        JOIN interpretation_jobs j ON j.job_id=r.job_id
        WHERE r.reservation_id=? AND r.status='HELD' AND r.generation=j.generation
          AND j.current_reservation_id=r.reservation_id AND j.status='DONE')`;
      const units=opType==="local_result"?0:Number(reservation.weightMilli);
      return [
        db.prepare(`UPDATE usage_periods SET reserved_milli=reserved_milli-?,
          used_milli=used_milli+? WHERE period_id=? AND reserved_milli>=? AND ${guard}`)
          .bind(units,units,reservation.periodId,units,rId),
        db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
          actual_cost_micro_zar=actual_cost_micro_zar+${actual}
          WHERE kind='day' AND window_start=(SELECT window_start FROM usage_reservations r
            JOIN usage_periods p ON p.period_id=r.period_id WHERE r.reservation_id=?)
            AND reserved_cost_micro_zar>=? AND ${guard}`)
          .bind(reservation.estCostMicroZar,rId,reservation.estCostMicroZar,rId),
        db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
          actual_cost_micro_zar=actual_cost_micro_zar+${actual}
          WHERE kind='month' AND window_start=(SELECT window_start FROM usage_reservations r
            JOIN usage_periods p ON p.period_id=r.period_id WHERE r.reservation_id=?)
            AND reserved_cost_micro_zar>=? AND ${guard}`)
          .bind(reservation.estCostMicroZar,rId,reservation.estCostMicroZar,rId),
        db.prepare(`INSERT INTO usage_ledger
          (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
          SELECT ?,r.reservation_id,r.generation,r.user_id,r.period_id,'COMMIT',?,r.op_type,${actual},?,?
          FROM usage_reservations r WHERE r.reservation_id=? AND r.status='HELD' AND ${guard}`)
          .bind(idGenerator.next(),units,"commit:"+rId,nowUtc(),rId,rId),
        db.prepare(`UPDATE usage_reservation_allocations SET status='COMMITTED'
          WHERE reservation_id=? AND status='HELD' AND ${guard}`).bind(rId,rId),
        db.prepare(`UPDATE usage_reservations SET status='COMMITTED',updated_at=?
          WHERE reservation_id=? AND status='HELD' AND ${guard}`).bind(nowUtc(),rId,rId)
      ];
    },

    prepareRelease(reservation) {
      if(!reservation || typeof reservation.reservationId!=="string") return [];
      const now=nowUtc();
      return [
        ...branchStatements(reservation,"SAFE",now),
        ...branchStatements(reservation,"KNOWN",now),
        ...branchStatements(reservation,"UNCERTAIN",now)
      ];
    },

    async sweep() {
      const now=nowUtc();
      const cutoff=iso(Date.parse(now)-UNCERTAIN_COST_SETTLEMENT_MS);
      const stale=iso(Date.parse(now)-STALE_RESERVATION_AGE_MS);
      const candidates=await db.prepare(`SELECT r.reservation_id FROM usage_reservations r
        JOIN interpretation_jobs j ON j.job_id=r.job_id
        WHERE r.status='HELD' AND r.created_at<=? AND
          (j.status='PENDING' OR (j.status='RUNNING' AND j.lease_expires_at<=?) OR j.generation>r.generation)
        ORDER BY r.created_at LIMIT 100`).bind(stale,now).all();
      let expired=0;
      for(const row of candidates.results||[]) {
        const reservation=await readReservation(row.reservation_id);
        if(!reservation) continue;
        const results=await db.batch(this.prepareRelease(reservation));
        if(results.some(item=>changed(item)>0)) expired++;
      }
      const reconciled=await db.prepare(`SELECT r.reservation_id,r.user_id,r.period_id,r.job_id,r.generation,
        r.est_cost_micro_zar,c.reconciled_actual_micro_zar
        FROM usage_reservations r JOIN usage_cost_reconciliations c ON c.reservation_id=r.reservation_id
        WHERE r.status='UNCERTAIN' ORDER BY r.created_at LIMIT 100`).all();
      let reconciledCount=0;
      for(const row of reconciled.results||[]) {
        if(Number(row.reconciled_actual_micro_zar)>Number(row.est_cost_micro_zar)) continue;
        const windows=await db.prepare("SELECT period_start FROM usage_periods WHERE period_id=?").bind(row.period_id).first();
        const periodStart=windows?.period_start;
        const utc=utcWindows(periodStart);
        const result=await db.batch([
          db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
            actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='day' AND window_start=?
            AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')`)
            .bind(row.est_cost_micro_zar,row.reconciled_actual_micro_zar,utc.day,row.est_cost_micro_zar,row.reservation_id),
          db.prepare(`UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,
            actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='month' AND window_start=?
            AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')`)
            .bind(row.est_cost_micro_zar,row.reconciled_actual_micro_zar,utc.month,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE usage_reservations SET status='UNCERTAIN_SETTLED',updated_at=? WHERE reservation_id=? AND status='UNCERTAIN'")
            .bind(now,row.reservation_id),
          db.prepare(`INSERT INTO usage_ledger
            (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
            SELECT ?,reservation_id,generation,user_id,period_id,'COST_RECONCILED',0,op_type,?,'reconciled:'||reservation_id,?
            FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN_SETTLED'`)
            .bind(idGenerator.next(),row.reconciled_actual_micro_zar,now,row.reservation_id)
        ]);
        if(result.length===4 && result.every(item=>changed(item)===1)) reconciledCount++;
      }
      const uncertain=await db.prepare(`SELECT reservation_id,est_cost_micro_zar,period_id
        FROM usage_reservations WHERE status='UNCERTAIN' AND created_at<=? LIMIT 100`).bind(cutoff).all();
      let settled=0;
      for(const row of uncertain.results||[]) {
        const period=await db.prepare("SELECT period_start FROM usage_periods WHERE period_id=?").bind(row.period_id).first();
        const windows=utcWindows(period.period_start);
        const result=await db.batch([
          db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='day' AND window_start=? AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')")
            .bind(row.est_cost_micro_zar,row.est_cost_micro_zar,windows.day,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE platform_cost_windows SET reserved_cost_micro_zar=reserved_cost_micro_zar-?,actual_cost_micro_zar=actual_cost_micro_zar+? WHERE kind='month' AND window_start=? AND reserved_cost_micro_zar>=? AND EXISTS(SELECT 1 FROM usage_reservations WHERE reservation_id=? AND status='UNCERTAIN')")
            .bind(row.est_cost_micro_zar,row.est_cost_micro_zar,windows.month,row.est_cost_micro_zar,row.reservation_id),
          db.prepare("UPDATE usage_reservations SET status='UNCERTAIN_SETTLED',updated_at=? WHERE reservation_id=? AND status='UNCERTAIN'")
            .bind(now,row.reservation_id),
          db.prepare(`INSERT INTO usage_ledger
            (entry_id,reservation_id,generation,user_id,period_id,kind,units_milli,op_type,cost_micro_zar,idempotency_key,created_at)
            SELECT ?,reservation_id,generation,user_id,period_id,'COST_SETTLED_UPPER_BOUND',0,op_type,est_cost_micro_zar,
              'upper-bound:'||reservation_id,? FROM usage_reservations
            WHERE reservation_id=? AND status='UNCERTAIN_SETTLED'`).bind(idGenerator.next(),now,row.reservation_id)
        ]);
        if(result.length===4 && result.every(item=>changed(item)===1)) settled++;
      }
      const warnings=warningsEnabled==="on" ? await sendWarnings({db,now,idGenerator,outboxRepository,payloadSealer,activeSealKeyId}) : 0;
      return Object.freeze({expired,reconciled:reconciledCount,settled,warnings});
    }
  });
}

async function sendWarnings({db,now,idGenerator,outboxRepository,payloadSealer,activeSealKeyId}) {
  if(!outboxRepository || typeof outboxRepository.enqueue!=="function" ||
    !payloadSealer || typeof payloadSealer.seal!=="function" || !activeSealKeyId) return 0;
  const rows=await db.prepare(`SELECT p.period_id,p.user_id,p.included_milli,p.used_milli,w.threshold_pct,
    c.conversation_id FROM usage_periods p
    JOIN usage_policy_warnings w ON w.policy_version_id=p.policy_version_id
    JOIN conversations c ON c.owner_user_id=p.user_id AND c.status='active'
    WHERE p.included_milli>0 AND p.used_milli*100>=p.included_milli*w.threshold_pct
    ORDER BY p.period_start,p.user_id,w.threshold_pct LIMIT 100`).all();
  let queued=0;
  for(const row of rows.results||[]) {
    const key="warn:"+row.period_id+":"+row.threshold_pct;
    await db.prepare("INSERT OR IGNORE INTO usage_warnings_sent(period_id,threshold_pct,created_at) VALUES(?,?,?)")
      .bind(row.period_id,row.threshold_pct,now).run();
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
        ownerUserId:row.user_id,payloadId,deliveryClass:"session",idempotencyKey:key,createdAt:now},
      sealed
    });
    if(result?.queued) queued++;
  }
  return queued;
}
