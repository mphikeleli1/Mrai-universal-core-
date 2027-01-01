function id(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 200 || /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value;
}
function utc(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new TypeError(label + " must be canonical UTC");
  }
  return value;
}
function changes(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

export function createD1JobsCandidateRepository(db) {
  if (!db?.prepare) throw new TypeError("D1 binding with prepare support required");
  return Object.freeze({
    async getByOwner(ownerUserId) {
      id(ownerUserId, "Owner ID");
      const row = await db.prepare(`
        SELECT candidate_id, owner_user_id, status AS candidate_status,
               created_at, updated_at, version, consent_id, consent_request_id, consent_purpose,
               consent_notice_version, consent_status, consent_accepted_at,
               consent_revoked_at
        FROM jobs_candidates
        WHERE owner_user_id = ?
        LIMIT 1
      `).bind(ownerUserId).first();
      if (!row) return null;
      return Object.freeze({
        candidateId: row.candidate_id,
        ownerUserId: row.owner_user_id,
        candidateStatus: row.candidate_status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        version: Number(row.version),
        consentId: row.consent_id,
        consentRequestId: row.consent_request_id,
        purpose: row.consent_purpose,
        noticeVersion: row.consent_notice_version,
        consentStatus: row.consent_status,
        acceptedAt: row.consent_accepted_at,
        revokedAt: row.consent_revoked_at
      });
    },

    async createWithConsent(input) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).sort().join(",") !== [
            "acceptedAt", "candidateId", "createdAt", "consentId", "consentRequestId", "noticeVersion", "ownerUserId", "purpose"
          ].sort().join(",")) throw new TypeError("Candidate and consent input is invalid");
      const candidateId = id(input.candidateId, "Candidate ID");
      const consentId = id(input.consentId, "Consent ID");
      const consentRequestId = id(input.consentRequestId, "Consent request ID");
      const ownerUserId = id(input.ownerUserId, "Owner ID");
      const acceptedAt = utc(input.acceptedAt, "Consent acceptance time");
      const createdAt = utc(input.createdAt, "Candidate creation time");
      if (Date.parse(acceptedAt) > Date.parse(createdAt)) throw new TypeError("Consent acceptance cannot follow candidate creation");
      if (input.purpose !== "CV_AND_JOB_SEARCH" || (typeof input.noticeVersion !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(input.noticeVersion))) {
        throw new TypeError("Candidate consent purpose or notice version is invalid");
      }
      const result = await db.prepare(`
        INSERT INTO jobs_candidates(
          candidate_id,owner_user_id,status,created_at,updated_at,version,
          consent_id,consent_request_id,consent_purpose,consent_notice_version,consent_status,
          consent_accepted_at,consent_revoked_at
        )
        VALUES(?,?,'ACTIVE',?,?,1,?,?,?,?,'ACTIVE',?,NULL)
        ON CONFLICT(owner_user_id) DO NOTHING
      `).bind(
        candidateId, ownerUserId, createdAt, createdAt, consentId, consentRequestId,
        input.purpose, input.noticeVersion, acceptedAt
      ).run();
      return Object.freeze({ created: changes(result) === 1 });
    },

    async revokeConsent({ ownerUserId, revokedAt }) {
      id(ownerUserId, "Owner ID");
      utc(revokedAt, "Consent revocation time");
      const result = await db.prepare(`
        UPDATE jobs_candidates
        SET consent_status='REVOKED',consent_revoked_at=?,
            status='PAUSED',updated_at=?,version=version+1
        WHERE owner_user_id=? AND status='ACTIVE'
          AND consent_purpose='CV_AND_JOB_SEARCH' AND consent_status='ACTIVE'
      `).bind(revokedAt, revokedAt, ownerUserId).run();
      const revoked = changes(result) === 1;
      return Object.freeze({ revoked, candidatePaused: revoked });
    }
  });
}
