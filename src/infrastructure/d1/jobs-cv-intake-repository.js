function id(value,label){if(typeof value!=="string"||!value.trim()||value.length>200||/[\x00-\x1f\x7f-\x9f]/u.test(value))throw new TypeError(label+" is invalid");return value;}
function utc(value,label){if(typeof value!=="string"||!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/u.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw new TypeError(label+" must be canonical UTC");return value;}
const changes=result=>Number(result?.meta?.changes??result?.changes??0);
const STATUSES=Object.freeze(["ACTIVE","COMPLETED","ABANDONED","EXPIRED"]);
function recordFromRow(r){return Object.freeze({intakeId:r.intake_id,candidateId:r.candidate_id,ownerUserId:r.owner_user_id,status:r.status,startedAt:r.started_at,lastActivityAt:r.last_activity_at,expiresAt:r.expires_at,endedAt:r.ended_at??null,version:Number(r.version)});}

export function createD1JobsCvIntakeRepository(db){
  if(!db?.prepare)throw new TypeError("D1 binding with prepare support required");
  return Object.freeze({
    async createActive({intakeId,candidateId,ownerUserId,startedAt,expiresAt}){
      id(intakeId,"Intake ID");id(candidateId,"Candidate ID");id(ownerUserId,"Owner ID");
      utc(startedAt,"Intake start time");utc(expiresAt,"Intake expiry time");
      if(Date.parse(expiresAt)<=Date.parse(startedAt))throw new TypeError("Intake expiry must follow its start");
      try{
        const result=await db.prepare(`INSERT INTO jobs_cv_intakes(
          intake_id,candidate_id,owner_user_id,status,started_at,last_activity_at,expires_at,ended_at,version
        ) VALUES(?,?,?,'ACTIVE',?,?,?,NULL,1)`).bind(
          intakeId,candidateId,ownerUserId,startedAt,startedAt,expiresAt
        ).run();
        return changes(result)===1?Object.freeze({created:true,intakeId}):Object.freeze({created:false,intakeId});
      }catch(error){
        const existing=await db.prepare(`SELECT intake_id FROM jobs_cv_intakes
          WHERE candidate_id=? AND status='ACTIVE' LIMIT 1`).bind(candidateId).first();
        if(existing)return Object.freeze({created:false,intakeId:existing.intake_id});
        throw error;
      }
    },
    async getActiveByCandidate({candidateId,ownerUserId}){
      id(candidateId,"Candidate ID");id(ownerUserId,"Owner ID");
      const row=await db.prepare(`SELECT * FROM jobs_cv_intakes
        WHERE candidate_id=? AND owner_user_id=? AND status='ACTIVE' LIMIT 1`)
        .bind(candidateId,ownerUserId).first();
      return row?recordFromRow(row):null;
    },
    async touch({intakeId,ownerUserId,lastActivityAt,expiresAt}){
      id(intakeId,"Intake ID");id(ownerUserId,"Owner ID");
      utc(lastActivityAt,"Intake activity time");utc(expiresAt,"Intake expiry time");
      if(Date.parse(expiresAt)<=Date.parse(lastActivityAt))throw new TypeError("Intake expiry must follow its last activity");
      const result=await db.prepare(`UPDATE jobs_cv_intakes
        SET last_activity_at=?,expires_at=?,version=version+1
        WHERE intake_id=? AND owner_user_id=? AND status='ACTIVE'
          AND julianday(?)>julianday(last_activity_at) AND julianday(?)>=julianday(expires_at)`)
        .bind(lastActivityAt,expiresAt,intakeId,ownerUserId,lastActivityAt,expiresAt).run();
      return changes(result)===1;
    },
    async close({intakeId,ownerUserId,status,endedAt}){
      id(intakeId,"Intake ID");id(ownerUserId,"Owner ID");
      if(!STATUSES.includes(status)||status==="ACTIVE")throw new TypeError("Intake close status is invalid");
      utc(endedAt,"Intake end time");
      const result=await db.prepare(`UPDATE jobs_cv_intakes
        SET status=?,ended_at=?,version=version+1
        WHERE intake_id=? AND owner_user_id=? AND status='ACTIVE'`).bind(
          status,endedAt,intakeId,ownerUserId
        ).run();
      return changes(result)===1;
    },
    async listExpired({now,limit=50}){
      utc(now,"Sweep time");
      if(!Number.isSafeInteger(limit)||limit<1||limit>200)throw new TypeError("Sweep limit is invalid");
      const rows=await db.prepare(`SELECT * FROM jobs_cv_intakes
        WHERE status='ACTIVE' AND expires_at<=?
        ORDER BY expires_at,intake_id LIMIT ?`).bind(now,limit).all();
      return Object.freeze((rows.results||[]).map(recordFromRow));
    }
  });
}
