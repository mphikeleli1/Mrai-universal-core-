function id(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 200 || /[\x00-\x1f\x7f-\x9f]/u.test(value)) throw new TypeError(label + " is invalid");
  return value;
}
function utc(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new TypeError(label + " must be canonical UTC");
  return value;
}
const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);

/** Durable consent persistence. All transitions are conditional and SQL-guarded. */
export function createD1JobsConsentRepository(db) {
  if (!db?.prepare || typeof db.batch !== "function") throw new TypeError("D1 binding with prepare and batch support required");
  return Object.freeze({
    async createPending(input) {
      const requestId=id(input.requestId,"Consent request ID"), owner=id(input.ownerUserId,"Owner ID");
      const eventId=id(input.requestInboundEventId,"Request inbound event ID");
      const createdAt=utc(input.createdAt,"Consent creation time"), expiresAt=utc(input.expiresAt,"Consent expiry");
      if (input.purpose!=="CV_AND_JOB_SEARCH" || typeof input.noticeVersion!=="string" ||
          !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(input.noticeVersion) ||
          typeof input.noticeSha256!=="string" || !/^[0-9a-f]{64}$/u.test(input.noticeSha256) ||
          Date.parse(expiresAt)<=Date.parse(createdAt)) throw new TypeError("Consent request fields are invalid");
      const existing=await db.prepare(`SELECT request_id,owner_user_id,purpose,notice_version,notice_sha256,
        request_inbound_event_id,created_at,expires_at,status
        FROM jobs_consent_requests WHERE request_id=? LIMIT 1`).bind(requestId).first();
      if (existing) {
        if (existing.owner_user_id!==owner || existing.purpose!==input.purpose ||
            existing.notice_version!==input.noticeVersion || existing.notice_sha256!==input.noticeSha256 ||
            existing.request_inbound_event_id!==eventId || existing.created_at!==createdAt ||
            existing.expires_at!==expiresAt) throw new Error("Idempotent Jobs consent request conflicts with stored evidence");
        return Object.freeze({created:false,requestId,status:existing.status});
      }
      const supersede=db.prepare("UPDATE jobs_consent_requests SET status='SUPERSEDED' WHERE owner_user_id=? AND purpose=? AND status='PENDING'")
        .bind(owner,input.purpose);
      const insert=db.prepare(`INSERT INTO jobs_consent_requests(
        request_id,owner_user_id,purpose,notice_version,notice_sha256,
        request_inbound_event_id,status,created_at,expires_at
      ) VALUES(?,?,?, ?,?,?, 'PENDING',?,?)`)
        .bind(requestId,owner,input.purpose,input.noticeVersion,input.noticeSha256,eventId,createdAt,expiresAt);
      try {
        await db.batch([supersede,insert]);
        return Object.freeze({created:true,requestId});
      } catch(error) {
        const raced=await db.prepare(`SELECT request_id,owner_user_id,purpose,notice_version,notice_sha256,
          request_inbound_event_id,created_at,expires_at,status
          FROM jobs_consent_requests WHERE request_id=? LIMIT 1`).bind(requestId).first();
        if (raced && raced.owner_user_id===owner && raced.purpose===input.purpose &&
            raced.notice_version===input.noticeVersion && raced.notice_sha256===input.noticeSha256 &&
            raced.request_inbound_event_id===eventId && raced.created_at===createdAt && raced.expires_at===expiresAt) {
          return Object.freeze({created:false,requestId,status:raced.status});
        }
        throw error;
      }
    },
    async getPendingByOwner(ownerUserId,purpose) {
      const row=await db.prepare(`SELECT request_id,owner_user_id,purpose,notice_version,notice_sha256,
        request_inbound_event_id,created_at,expires_at,failed_attempts
        FROM jobs_consent_requests WHERE owner_user_id=? AND purpose=? AND status='PENDING'
        ORDER BY created_at DESC LIMIT 1`).bind(id(ownerUserId,"Owner ID"),purpose).first();
      return row ?? null;
    },
    async expirePending({requestId,ownerUserId,expiredAt}) {
      const result=await db.prepare(`UPDATE jobs_consent_requests SET status='EXPIRED'
        WHERE request_id=? AND owner_user_id=? AND status='PENDING' AND expires_at<=?`)
        .bind(id(requestId,"Consent request ID"),id(ownerUserId,"Owner ID"),utc(expiredAt,"Consent expiry time")).run();
      return changes(result)===1;
    },
    async getAcceptedByReplyEvent({ replyInboundEventId, ownerUserId }) {
      const row = await db.prepare(`SELECT request_id,owner_user_id,purpose,notice_version,
        reply_inbound_event_id,accepted_at,status
        FROM jobs_consent_requests
        WHERE reply_inbound_event_id=? AND owner_user_id=? AND status='ACCEPTED' LIMIT 1`)
        .bind(id(replyInboundEventId,"Reply inbound event ID"),id(ownerUserId,"Owner ID")).first();
      return row ?? null;
    },
    async acceptPending(input) {
      const result=await db.prepare(`UPDATE jobs_consent_requests
        SET reply_inbound_event_id=?,status='ACCEPTED',accepted_at=?,consumed_at=?
        WHERE request_id=? AND owner_user_id=? AND request_inbound_event_id=?
          AND status='PENDING' AND expires_at>? AND created_at<=?
          AND failed_attempts<3`)
        .bind(id(input.replyInboundEventId,"Reply inbound event ID"),
          utc(input.acceptedAt,"Consent acceptance time"),utc(input.consumedAt,"Consent consumption time"),
          id(input.requestId,"Consent request ID"),id(input.ownerUserId,"Owner ID"),
          id(input.requestInboundEventId,"Request inbound event ID"),
          utc(input.acceptedAt,"Consent acceptance time"),utc(input.acceptedAt,"Consent acceptance time")).run();
      return changes(result)===1;
    },
    async recordFailedAttempt({requestId,ownerUserId,inboundEventId,attemptedAt}) {
      const request=id(requestId,"Consent request ID"), owner=id(ownerUserId,"Owner ID");
      const event=id(inboundEventId,"Failed reply event ID"), at=utc(attemptedAt,"Failed reply time");
      const existing=await db.prepare("SELECT attempt_id FROM jobs_consent_attempts WHERE inbound_event_id=? LIMIT 1")
        .bind(event).first();
      if(existing)return false;
      const insert=db.prepare(`INSERT INTO jobs_consent_attempts(
        attempt_id,request_id,owner_user_id,inbound_event_id,outcome,attempted_at
      )
      SELECT ?,?,?,?,'REJECTED',?
      WHERE EXISTS (
        SELECT 1 FROM jobs_consent_requests
        WHERE request_id=? AND owner_user_id=? AND status='PENDING'
          AND failed_attempts<3 AND expires_at>?
      )`).bind(event,request,owner,event,at,request,owner,at);
      const update=db.prepare(`UPDATE jobs_consent_requests
        SET failed_attempts=failed_attempts+1
        WHERE request_id=? AND owner_user_id=? AND status='PENDING' AND failed_attempts<3
          AND EXISTS (SELECT 1 FROM jobs_consent_attempts WHERE attempt_id=?)
      `).bind(request,owner,event);
      try {
        const results=await db.batch([insert,update]);
        return changes(results[1])===1;
      } catch(error) {
        const duplicate=await db.prepare("SELECT attempt_id FROM jobs_consent_attempts WHERE inbound_event_id=? LIMIT 1")
          .bind(event).first();
        if(duplicate)return false;
        throw error;
      }
    }
  });
}
