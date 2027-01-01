function id(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$/u.test(value)) {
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
  if (!db?.prepare || !db?.batch) throw new TypeError("D1 binding with batch support required");
  return Object.freeze({
    async getByOwner(ownerUserId) {
      id(ownerUserId, "Owner ID");
      const row = await db.prepare(`
        SELECT c.candidate_id, c.owner_user_id, c.status AS candidate_status,
               c.created_at, c.updated_at, c.version,
               s.consent_id, s.purpose, s.notice_version,
               s.status AS consent_status, s.accepted_at, s.revoked_at
        FROM jobs_candidates c
        LEFT JOIN jobs_candidate_consents s
          ON s.candidate_id = c.candidate_id AND s.owner_user_id = c.owner_user_id
        WHERE c.owner_user_id = ?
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
        consentId: row.consent_id ?? null,
        purpose: row.purpose ?? null,
        noticeVersion: row.notice_version ?? null,
        consentStatus: row.consent_status ?? null,
        acceptedAt: row.accepted_at ?? null,
        revokedAt: row.revoked_at ?? null
      });
    },

    async createWithConsent(input) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).sort().join(",") !== [
            "acceptedAt", "candidateId", "consentId", "noticeVersion", "ownerUserId", "purpose"
          ].sort().join(",")) throw new TypeError("Candidate and consent input is invalid");
      const candidateId = id(input.candidateId, "Candidate ID");
      const consentId = id(input.consentId, "Consent ID");
      const ownerUserId = id(input.ownerUserId, "Owner ID");
      const acceptedAt = utc(input.acceptedAt, "Consent acceptance time");
      if (input.purpose !== "CV_AND_JOB_SEARCH" || input.noticeVersion !== "jobs-candidate-consent-v1") {
        throw new TypeError("Candidate consent purpose or notice version is invalid");
      }
      const results = await db.batch([
        db.prepare(`
          INSERT INTO jobs_candidates(candidate_id,owner_user_id,status,created_at,updated_at,version)
          VALUES(?,?,'ACTIVE',?,?,1)
          ON CONFLICT(owner_user_id) DO NOTHING
        `).bind(candidateId, ownerUserId, acceptedAt, acceptedAt),
        db.prepare(`
          INSERT INTO jobs_candidate_consents(
            consent_id,candidate_id,owner_user_id,purpose,notice_version,status,accepted_at,revoked_at
          )
          SELECT ?,c.candidate_id,c.owner_user_id,?,?,'ACTIVE',?,NULL
          FROM jobs_candidates c
          WHERE c.candidate_id=? AND c.owner_user_id=? AND c.status='ACTIVE'
            AND NOT EXISTS (
              SELECT 1 FROM jobs_candidate_consents s
              WHERE s.candidate_id=c.candidate_id AND s.purpose=?
            )
        `).bind(
          consentId, input.purpose, input.noticeVersion, acceptedAt,
          candidateId, ownerUserId, input.purpose
        )
      ]);
      if (!Array.isArray(results) || results.length !== 2) {
        throw new Error("Candidate enrolment batch returned an unexpected result");
      }
      const candidateCreated = changes(results[0]) === 1;
      const consentCreated = changes(results[1]) === 1;
      if (candidateCreated !== consentCreated) {
        throw new Error("Candidate and consent persistence were not atomic");
      }
      return Object.freeze({ created: candidateCreated });
    },

    async revokeConsent({ ownerUserId, revokedAt }) {
      id(ownerUserId, "Owner ID");
      utc(revokedAt, "Consent revocation time");
      const results = await db.batch([
        db.prepare(`
          UPDATE jobs_candidate_consents SET status='REVOKED',revoked_at=?
          WHERE owner_user_id=? AND purpose='CV_AND_JOB_SEARCH' AND status='ACTIVE'
        `).bind(revokedAt, ownerUserId),
        db.prepare(`
          UPDATE jobs_candidates SET status='PAUSED',updated_at=?,version=version+1
          WHERE owner_user_id=? AND status='ACTIVE'
            AND EXISTS (
              SELECT 1 FROM jobs_candidate_consents s
              WHERE s.candidate_id=jobs_candidates.candidate_id
                AND s.owner_user_id=jobs_candidates.owner_user_id
                AND s.purpose='CV_AND_JOB_SEARCH' AND s.status='REVOKED'
            )
        `).bind(revokedAt, ownerUserId)
      ]);
      if (!Array.isArray(results) || results.length !== 2) {
        throw new Error("Consent revocation batch returned an unexpected result");
      }
      const consentRevoked = changes(results[0]) === 1;
      const candidatePaused = changes(results[1]) === 1;
      if (consentRevoked !== candidatePaused) {
        throw new Error("Consent revocation did not pause the candidate atomically");
      }
      return Object.freeze({ revoked: consentRevoked, candidatePaused });
    }
  });
}
