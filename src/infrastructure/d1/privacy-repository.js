// Storage for the "see what you keep" and "delete my data" commands (privacy phase P4).
// Only a hash of the one-time code is ever stored. Nothing here holds message text.
const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);

export function createD1PrivacyRepository(db) {
  if (!db?.prepare) throw new TypeError("D1 binding required");
  return Object.freeze({
    async getLive(userId) {
      const row = await db.prepare(`SELECT confirmation_id,status,code_hash,code_key_id,failed_attempts,
          created_at,expires_at
        FROM erasure_confirmations WHERE subject_user_id=? AND status IN ('pending','confirmed')`)
        .bind(userId).first();
      return row ? Object.freeze({
        confirmationId: row.confirmation_id, status: row.status, codeHash: row.code_hash,
        codeKeyId: row.code_key_id, failedAttempts: row.failed_attempts,
        createdAt: row.created_at, expiresAt: row.expires_at
      }) : null;
    },
    async getSummary(userId) {
      const name = await db.prepare("SELECT preferred_name FROM user_profile WHERE user_id=?").bind(userId).first();
      const sent = await db.prepare(`SELECT COUNT(*) AS n, MIN(ie.received_at) AS since
        FROM inbound_events ie JOIN protected_payloads p ON p.payload_id=ie.payload_id
        WHERE ie.owner_user_id=? AND ie.provider_event_type='incomingMessageReceived' AND p.erased_at IS NULL`)
        .bind(userId).first();
      const replies = await db.prepare(`SELECT COUNT(*) AS n
        FROM outbound_messages om JOIN protected_payloads p ON p.payload_id=om.payload_id
        WHERE om.owner_user_id=? AND om.status='SENT_ACCEPTED' AND p.erased_at IS NULL`)
        .bind(userId).first();
      return Object.freeze({
        name: name?.preferred_name ?? null, messages: Number(sent?.n ?? 0),
        replies: Number(replies?.n ?? 0), since: sent?.since ?? null
      });
    },
    prepareCancelPending(userId) {
      return db.prepare("UPDATE erasure_confirmations SET status='cancelled' WHERE subject_user_id=? AND status='pending'")
        .bind(userId);
    },
    prepareCreate({ confirmationId, subjectUserId, codeHash, codeKeyId, createdAt, expiresAt }) {
      return db.prepare(`INSERT INTO erasure_confirmations
        (confirmation_id,subject_user_id,scope,code_hash,code_key_id,status,failed_attempts,created_at,expires_at)
        VALUES(?,?,'all_content',?,?,'pending',0,?,?)`)
        .bind(confirmationId, subjectUserId, codeHash, codeKeyId, createdAt, expiresAt);
    },
    prepareExpire(confirmationId) {
      return db.prepare("UPDATE erasure_confirmations SET status='expired' WHERE confirmation_id=? AND status='pending'")
        .bind(confirmationId);
    },
    prepareWrongCode(confirmationId) {
      return db.prepare(`UPDATE erasure_confirmations
        SET failed_attempts=failed_attempts+1,
            status=CASE WHEN failed_attempts+1>=3 THEN 'cancelled' ELSE 'pending' END
        WHERE confirmation_id=? AND status='pending'`).bind(confirmationId);
    },
    prepareConfirm({ confirmationId, confirmedAt, farewellOutboundId }) {
      return db.prepare(`UPDATE erasure_confirmations
        SET status='confirmed',confirmed_at=?,farewell_outbound_id=?
        WHERE confirmation_id=? AND status='pending' AND expires_at>?`)
        .bind(confirmedAt, farewellOutboundId, confirmationId, confirmedAt);
    },
    // Stops the whole batch (including the goodbye message) if the confirmation did not apply.
    prepareAbortUnlessConfirmed({ confirmationId, farewellOutboundId }) {
      return db.prepare(`INSERT INTO intake_abort SELECT 1 WHERE NOT EXISTS(
        SELECT 1 FROM erasure_confirmations
        WHERE confirmation_id=? AND status='confirmed' AND farewell_outbound_id=?)`)
        .bind(confirmationId, farewellOutboundId);
    },
    async expireOldPending(now) {
      const result = await db.prepare("UPDATE erasure_confirmations SET status='expired' WHERE status='pending' AND expires_at<=?")
        .bind(now).run();
      return changes(result);
    },
    // Confirmed requests whose goodbye has left the queue, or that have waited too long.
    async listDue({ waitedSince, limit }) {
      const rows = await db.prepare(`SELECT c.confirmation_id,c.subject_user_id
        FROM erasure_confirmations c
        LEFT JOIN outbound_messages om ON om.outbound_message_id=c.farewell_outbound_id
        WHERE c.status='confirmed'
          AND (om.status IS NULL OR om.status NOT IN ('PENDING','SENDING') OR c.confirmed_at<=?)
        ORDER BY c.confirmed_at,c.confirmation_id LIMIT ?`).bind(waitedSince, limit).all();
      return (rows.results ?? []).map(row => Object.freeze({
        confirmationId: row.confirmation_id, subjectUserId: row.subject_user_id
      }));
    }
  });
}
