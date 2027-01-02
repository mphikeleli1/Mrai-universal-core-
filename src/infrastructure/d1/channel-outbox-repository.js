function isUniqueConflict(error) { return /unique constraint|constraint failed/i.test(String(error?.message || error)); }

export function createD1ChannelOutboxRepository(db) {
  return Object.freeze({
    async enqueue({ message, sealed }) {
      if (!message || !sealed || message.ownerUserId !== sealed.ownerUserId ||
          message.payloadId !== sealed.payloadId || sealed.purpose !== "whatsapp-outbound") {
        throw new TypeError("Outbound payload ownership, ID or purpose mismatch");
      }
      try {
      await db.batch([
        db.prepare(`INSERT INTO protected_payloads
          (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
          VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(
            sealed.payloadId, sealed.ownerUserId, sealed.purpose, sealed.keyId,
            sealed.algorithm, sealed.nonceB64, sealed.ciphertextB64, sealed.authTagB64, message.createdAt
          ),
        db.prepare(`INSERT INTO outbound_messages
          (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,
           lease_expires_at,fencing_token,attempt_count,provider_message_id,created_at,updated_at,version)
          VALUES(?,?,?,?,?,'PENDING',?,NULL,NULL,0,NULL,?,?,1)`).bind(
            message.outboundMessageId, message.conversationId, message.ownerUserId,
            sealed.payloadId, message.deliveryClass, message.idempotencyKey,
            message.createdAt, message.createdAt
          )
      ]);
      return Object.freeze({ queued: true, outboundMessageId: message.outboundMessageId });
      } catch (error) {
        if (!isUniqueConflict(error)) throw error;
        const existing = await db.prepare("SELECT outbound_message_id FROM outbound_messages WHERE idempotency_key = ?")
          .bind(message.idempotencyKey).first();
        if (existing) return Object.freeze({ queued: false, duplicate: true, outboundMessageId: existing.outbound_message_id });
        throw error;
      }
    },

    async claimPending({ now, leaseExpiresAt, fencingToken }) {
      const row = await db.prepare(`
        UPDATE outbound_messages
        SET status = 'SENDING', lease_expires_at = ?, fencing_token = ?,
            attempt_count = attempt_count + 1, version = version + 1, updated_at = ?
        WHERE outbound_message_id = (
          SELECT outbound_message_id FROM outbound_messages
          WHERE status = 'PENDING' ORDER BY created_at, outbound_message_id LIMIT 1
        ) AND status = 'PENDING'
        RETURNING outbound_message_id, conversation_id, owner_user_id, payload_id,
                  delivery_class, status, idempotency_key, lease_expires_at,
                  fencing_token, attempt_count, version
      `).bind(leaseExpiresAt, fencingToken, now).first();
      if (!row) return null;
      return Object.freeze({
        outboundMessageId: row.outbound_message_id,
        conversationId: row.conversation_id,
        ownerUserId: row.owner_user_id,
        payloadId: row.payload_id,
        deliveryClass: row.delivery_class,
        status: row.status,
        idempotencyKey: row.idempotency_key,
        leaseExpiresAt: row.lease_expires_at,
        fencingToken: row.fencing_token,
        attemptCount: row.attempt_count,
        version: row.version
      });
    },

    async getClaimedPayload({ outboundMessageId, ownerUserId, fencingToken }) {
      const row = await db.prepare(`
        SELECT o.outbound_message_id, o.conversation_id, o.owner_user_id, o.payload_id,
               o.delivery_class, o.status, o.idempotency_key, o.fencing_token,
               p.purpose, p.key_id, p.algorithm, p.nonce_b64, p.ciphertext_b64, p.auth_tag_b64
        FROM outbound_messages o
        JOIN protected_payloads p ON p.payload_id = o.payload_id AND p.owner_user_id = o.owner_user_id
        WHERE o.outbound_message_id = ? AND o.owner_user_id = ?
          AND o.status = 'SENDING' AND o.fencing_token = ?
      `).bind(outboundMessageId, ownerUserId, fencingToken).first();
      if (!row) return null;
      return Object.freeze({
        outboundMessageId: row.outbound_message_id,
        conversationId: row.conversation_id,
        ownerUserId: row.owner_user_id,
        payloadId: row.payload_id,
        deliveryClass: row.delivery_class,
        status: row.status,
        idempotencyKey: row.idempotency_key,
        fencingToken: row.fencing_token,
        sealed: {
          payloadId: row.payload_id, ownerUserId: row.owner_user_id,
          purpose: row.purpose, keyId: row.key_id, algorithm: row.algorithm,
          nonceB64: row.nonce_b64, ciphertextB64: row.ciphertext_b64,
          authTagB64: row.auth_tag_b64
        }
      });
    },

    async settle({ outboundMessageId, fencingToken, attemptId, outcome, providerMessageId, attemptedAt }) {
      if (!["accepted","rejected","unknown"].includes(outcome)) throw new TypeError("Invalid provider outcome");
      if (outcome === "accepted" && (typeof providerMessageId !== "string" || !providerMessageId)) {
        throw new TypeError("Accepted provider outcome requires a provider message ID");
      }
      const nextStatus = outcome === "accepted" ? "SENT_ACCEPTED" : outcome === "rejected" ? "FAILED_FINAL" : "UNKNOWN";
      const results = await db.batch([
        db.prepare(`INSERT INTO outbound_attempts
          (attempt_id,outbound_message_id,attempt_number,fencing_token,outcome,provider_message_id,attempted_at)
          SELECT ?, outbound_message_id, attempt_count, ?, ?, ?, ?
          FROM outbound_messages
          WHERE outbound_message_id = ? AND status = 'SENDING' AND fencing_token = ?`).bind(
            attemptId, fencingToken, outcome, providerMessageId ?? null, attemptedAt,
            outboundMessageId, fencingToken
          ),
        db.prepare(`UPDATE outbound_messages
          SET status = ?, provider_message_id = ?, lease_expires_at = NULL,
              fencing_token = NULL, updated_at = ?, version = version + 1
          WHERE outbound_message_id = ? AND status = 'SENDING' AND fencing_token = ?`).bind(
            nextStatus, outcome === "accepted" ? providerMessageId : null, attemptedAt,
            outboundMessageId, fencingToken
          )
      ]);
      const attemptChanges = results?.[0]?.meta?.changes ?? 0;
      const messageChanges = results?.[1]?.meta?.changes ?? 0;
      return Object.freeze({ applied: attemptChanges === 1 && messageChanges === 1, status: nextStatus });
    },

    async markExpiredSendingUnknown(now, idGenerator) {
      if (typeof now !== "string" || !Number.isFinite(Date.parse(now)) ||
          typeof idGenerator?.next !== "function") throw new TypeError("Valid expiry time and ID generator are required");
      const rows = await db.prepare(`
        SELECT outbound_message_id, attempt_count, fencing_token
        FROM outbound_messages
        WHERE status = 'SENDING' AND lease_expires_at <= ?
        ORDER BY lease_expires_at, outbound_message_id
      `).bind(now).all();
      const expired = rows.results || [];
      if (!expired.length) return 0;
      const statements = [];
      for (const row of expired) {
        statements.push(db.prepare(`
          INSERT INTO outbound_attempts
            (attempt_id,outbound_message_id,attempt_number,fencing_token,outcome,provider_message_id,attempted_at)
          SELECT ?, outbound_message_id, attempt_count, fencing_token, 'unknown', NULL, ?
          FROM outbound_messages
          WHERE outbound_message_id = ? AND status = 'SENDING'
            AND fencing_token = ? AND lease_expires_at <= ?
        `).bind(idGenerator.next(), now, row.outbound_message_id, row.fencing_token, now));
        statements.push(db.prepare(`
          UPDATE outbound_messages
          SET status = 'UNKNOWN', lease_expires_at = NULL, fencing_token = NULL,
              updated_at = ?, version = version + 1
          WHERE outbound_message_id = ? AND status = 'SENDING'
            AND fencing_token = ? AND lease_expires_at <= ?
        `).bind(now, row.outbound_message_id, row.fencing_token, now));
      }
      const results = await db.batch(statements);
      let updated = 0;
      for (let index = 1; index < results.length; index += 2) updated += results[index]?.meta?.changes ?? 0;
      return updated;
    },

    async findAcceptedAttemptByIdempotencyKey(idempotencyKey,receivedAt) {
      if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() ||
          typeof receivedAt !== "string" || !Number.isFinite(Date.parse(receivedAt))) {
        throw new TypeError("Outbound idempotency key and inbound receipt time are required");
      }
      const row=await db.prepare(`SELECT a.attempted_at,a.provider_message_id
        FROM outbound_attempts a
        JOIN outbound_messages o ON o.outbound_message_id=a.outbound_message_id
        WHERE o.idempotency_key=? AND o.status='SENT_ACCEPTED'
          AND a.outcome='accepted' AND a.attempted_at<=?
        ORDER BY a.attempted_at,a.attempt_id LIMIT 1`)
        .bind(idempotencyKey,receivedAt).first();
      return row?Object.freeze({attemptedAt:row.attempted_at,providerMessageId:row.provider_message_id}):null;
    },

    async findByIdempotencyKey(idempotencyKey) {
      if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) throw new TypeError("Outbound idempotency key is required");
      const row = await db.prepare(`
        SELECT o.outbound_message_id, o.conversation_id, o.owner_user_id, o.payload_id,
               o.delivery_class, o.status, o.idempotency_key, o.provider_message_id,
               p.purpose, p.key_id, p.algorithm, p.nonce_b64, p.ciphertext_b64, p.auth_tag_b64
        FROM outbound_messages o
        JOIN protected_payloads p ON p.payload_id=o.payload_id AND p.owner_user_id=o.owner_user_id
        WHERE o.idempotency_key=? LIMIT 1
      `).bind(idempotencyKey).first();
      if (!row) return null;
      return Object.freeze({
        outboundMessageId: row.outbound_message_id, conversationId: row.conversation_id,
        ownerUserId: row.owner_user_id, payloadId: row.payload_id,
        deliveryClass: row.delivery_class, status: row.status, idempotencyKey: row.idempotency_key,
        providerMessageId: row.provider_message_id,
        sealed: Object.freeze({
          payloadId: row.payload_id, ownerUserId: row.owner_user_id, purpose: row.purpose,
          keyId: row.key_id, algorithm: row.algorithm, nonceB64: row.nonce_b64,
          ciphertextB64: row.ciphertext_b64, authTagB64: row.auth_tag_b64
        })
      });
    },

    async findByProviderMessageId(providerMessageId) {
      const row = await db.prepare(`SELECT outbound_message_id, conversation_id, owner_user_id, status
        FROM outbound_messages WHERE provider_message_id = ? LIMIT 1`).bind(providerMessageId).first();
      return row && Object.freeze({
        outboundMessageId: row.outbound_message_id, conversationId: row.conversation_id,
        ownerUserId: row.owner_user_id, status: row.status
      });
    }
  });
}