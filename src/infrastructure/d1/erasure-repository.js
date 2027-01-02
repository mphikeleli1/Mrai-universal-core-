// One controlled way to erase a person's sealed content (privacy phase P2).
// Rows are kept so links and audit history survive. Only the content is blanked, and only
// for the person named in the recorded request. Its only caller is the privacy erase step,
// which exists only when the setting PRIVACY_COMMANDS is "on" (privacy phase P4).
const UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isUtcTimestamp = value => typeof value === "string" && UTC_MILLIS.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
const isId = value => typeof value === "string" && value.length > 0 && value.length <= 200;
const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);

const BLANK_STEP = 2;
const JOBS_BLANK_STEP = 4;
const COMPLETE_STEP = 13;

export function createD1ErasureRepository(db) {
  if (!db?.prepare || !db?.batch) throw new TypeError("D1 binding with batch support required");
  return Object.freeze({
    prepareEraseSubject({ requestId, subjectUserId, now, confirmationId = null } = {}) {
      if (!isId(requestId) || !isId(subjectUserId) || !isUtcTimestamp(now) ||
          (confirmationId !== null && !isId(confirmationId))) {
        throw new TypeError("Invalid erasure request");
      }
      const statements = [
        // 0. Record the request. An unknown person fails here and nothing else runs.
        db.prepare(`INSERT INTO erasure_requests(request_id,subject_user_id,scope,requested_at)
          VALUES(?,?,'all_content',?)`).bind(requestId, subjectUserId, now),
        // 1. Grant erasure for every sealed payload the person owns. The database checks ownership.
        db.prepare(`INSERT INTO erasure_grants(payload_id,request_id,granted_at)
          SELECT payload_id,?,? FROM protected_payloads WHERE owner_user_id=? AND erased_at IS NULL`)
          .bind(requestId, now, subjectUserId),
        // 2. Blank the content. The database allows only this exact change, and only with a grant.
        db.prepare(`UPDATE protected_payloads
          SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',erased_at=?
          WHERE owner_user_id=? AND erased_at IS NULL`).bind(now, subjectUserId),
        // 3. Grant the same Core erasure request access to candidate-scoped Jobs payloads.
        db.prepare(`INSERT INTO jobs_payload_erasure_grants(payload_id,request_id,granted_at)
          SELECT payload_id,?,? FROM jobs_protected_payloads
          WHERE owner_user_id=? AND erased_at IS NULL`).bind(requestId,now,subjectUserId),
        // 4. Blank Jobs ciphertext and wrapped DEKs. The Jobs table enforces the grant.
        db.prepare(`UPDATE jobs_protected_payloads
          SET ciphertext_b64='',nonce_b64='',auth_tag_b64='',
              wrapped_dek_nonce_b64='',wrapped_dek_ciphertext_b64='',
              wrapped_dek_auth_tag_b64='',erased_at=?
          WHERE owner_user_id=? AND erased_at IS NULL`).bind(now,subjectUserId),
        // 5. Close active Jobs CV intakes without deleting non-content activity evidence.
        db.prepare("UPDATE jobs_cv_intakes SET status='ABANDONED',ended_at=?,version=version+1 WHERE owner_user_id=? AND status='ACTIVE'").bind(now,subjectUserId),
        // 6. Nothing is sent after erasure. Replies already sent or unknown keep their status.
        db.prepare(`UPDATE outbound_messages SET status='FAILED_FINAL',updated_at=?,version=version+1
          WHERE owner_user_id=? AND status='PENDING'`).bind(now, subjectUserId),
        // 7. Revoke the route and break the link between the phone number and this record.
        db.prepare(`UPDATE channel_routes SET status='revoked',lookup_hash='erased:'||route_id,updated_at=?
          WHERE owner_user_id=?`).bind(now, subjectUserId),
        // 8. Close the conversation.
        db.prepare(`UPDATE conversations SET status='closed',updated_at=?,version=version+1
          WHERE owner_user_id=? AND status='active'`).bind(now, subjectUserId),
        // 9. Nothing waiting for approval can be approved any more.
        db.prepare(`UPDATE approvals SET status='superseded',decided_at=?
          WHERE owner_user_id=? AND status IN ('pending','approved')`).bind(now, subjectUserId),
        // 10. Close the identity and make its number hash unmatchable.
        db.prepare(`UPDATE identities SET status='closed',lookup_hash='erased:'||user_id,updated_at=?,version=version+1
          WHERE user_id=?`).bind(now, subjectUserId),
        // 11. Delete the saved name.
        db.prepare("DELETE FROM user_profile WHERE user_id=?").bind(subjectUserId),
        // 12. Record that it happened, without any content.
        db.prepare(`INSERT INTO erasure_log(request_id,subject_user_id,payloads_erased,method,erased_at)
          SELECT ?,?,(SELECT COUNT(*) FROM erasure_grants WHERE request_id=?)
            +(SELECT COUNT(*) FROM jobs_payload_erasure_grants WHERE request_id=?),
            'in_place_blanking',?`).bind(requestId, subjectUserId, requestId, requestId, now),
        // 13. Close the request. The database allows this once.
        db.prepare("UPDATE erasure_requests SET completed_at=? WHERE request_id=? AND completed_at IS NULL")
          .bind(now, requestId)
      ];
      if (confirmationId !== null) {
        // 11. A request made in WhatsApp: mark its confirmation done and clear the code hash.
        statements.push(db.prepare(`UPDATE erasure_confirmations SET status='done',request_id=?,code_hash=''
          WHERE confirmation_id=? AND subject_user_id=? AND status='confirmed'`)
          .bind(requestId, confirmationId, subjectUserId));
        // 12. Stop the whole batch if that confirmation was not ready, so nothing is erased.
        statements.push(db.prepare(`INSERT INTO intake_abort SELECT 1 WHERE NOT EXISTS(
          SELECT 1 FROM erasure_confirmations WHERE confirmation_id=? AND status='done' AND request_id=?)`)
          .bind(confirmationId, requestId));
      }
      return Object.freeze({
        statements: Object.freeze(statements), count: statements.length,
        interpret(results) {
          if (!Array.isArray(results) || results.length !== statements.length) {
            throw new TypeError("Erasure result slice is invalid");
          }
          if (changes(results[COMPLETE_STEP]) !== 1) {
            throw Object.assign(new Error("Erasure could not be completed"), { code: "ERASURE_INCOMPLETE" });
          }
          return Object.freeze({ status: "erased", requestId, payloadsErased: changes(results[BLANK_STEP]) + changes(results[JOBS_BLANK_STEP]) });
        }
      });
    },
    async eraseSubject(input) {
      const prepared = this.prepareEraseSubject(input);
      return prepared.interpret(await db.batch(prepared.statements));
    }
  });
}
