function isUniqueConflict(error) {
  return /unique constraint|constraint failed/i.test(String(error?.message || error));
}

export function createD1ChannelInboundRepository(db) {
  return Object.freeze({
    async countRecentMessages({ conversationId, since }) {
      if (typeof conversationId !== "string" || !conversationId ||
          typeof since !== "string" || !Number.isFinite(Date.parse(since))) {
        throw new TypeError("Conversation ID and valid rate-limit window are required");
      }
      const row = await db.prepare(`
        SELECT COUNT(*) AS message_count
        FROM inbound_events
        WHERE conversation_id = ?
          AND provider_event_type = 'incomingMessageReceived'
          AND received_at > ?
      `).bind(conversationId, since).first();
      return Number(row?.message_count ?? 0);
    },

    async insertMessage({ event, dedupeKey, sealed }) {
      try {
        const results = await db.batch([
          db.prepare(`INSERT INTO protected_payloads
            (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
            VALUES(?,?,?,?,?,?,?,?,?,NULL)`).bind(
              sealed.payloadId, sealed.ownerUserId, sealed.purpose, sealed.keyId,
              sealed.algorithm, sealed.nonceB64, sealed.ciphertextB64, sealed.authTagB64, event.receivedAt
            ),
          db.prepare(`INSERT INTO inbound_events
            (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
            VALUES(?,?,?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`).bind(
              event.eventId, event.channel, event.providerMessageId, event.ownerUserId,
              event.conversationId, event.payloadId, event.providerTimestamp, event.receivedAt
            )
        ]);
        return Object.freeze({ inserted: true, results });
      } catch (error) {
        if (!isUniqueConflict(error)) throw error;
        const existing = await db.prepare(`SELECT event_id FROM inbound_events
          WHERE channel = ? AND provider_message_id = ? AND provider_event_type = 'incomingMessageReceived'`)
          .bind(event.channel, event.providerMessageId).first();
        if (existing) return Object.freeze({ inserted: false });
        throw error;
      }
    },

    async insertStatus({ event, evidence }) {
      try {
        const outbound = await db.prepare(`SELECT outbound_message_id, conversation_id
          FROM outbound_messages WHERE provider_message_id = ? LIMIT 1`)
          .bind(event.providerMessageId).first();
        const matched = Boolean(outbound);
        await db.batch([
          db.prepare(`INSERT INTO inbound_events
            (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
            VALUES(?,? ,?,'outgoingMessageStatus',?,NULL,NULL,NULL,?,?,?)`).bind(
              evidence.evidenceId, event.channel, event.providerMessageId, event.providerStatus,
              event.providerTimestamp, evidence.receivedAt, matched ? "STATUS_MATCHED" : "STATUS_UNMATCHED"
            ),
          db.prepare(`INSERT INTO delivery_evidence
            (evidence_id,channel,provider_message_id,provider_status,outbound_message_id,conversation_id,received_at,matched_at)
            VALUES(?,?,?,?,?,?,?,?)`).bind(
              evidence.evidenceId, event.channel, event.providerMessageId, event.providerStatus,
              outbound?.outbound_message_id ?? null, outbound?.conversation_id ?? null,
              evidence.receivedAt, matched ? evidence.receivedAt : null
            )
        ]);
        return Object.freeze({ inserted: true, matched });
      } catch (error) {
        if (!isUniqueConflict(error)) throw error;
        const existing = await db.prepare(`SELECT event_id FROM inbound_events
          WHERE channel = ? AND provider_message_id = ? AND provider_status = ?
            AND provider_event_type = 'outgoingMessageStatus'`)
          .bind(event.channel, event.providerMessageId, event.providerStatus).first();
        if (existing) return Object.freeze({ inserted: false, duplicate: true });
        throw error;
      }
    },

    async matchUnmatchedStatuses({ providerMessageId, outboundMessageId, conversationId, matchedAt, idGenerator }) {
      const rows = await db.prepare(`SELECT evidence_id, provider_status, received_at
        FROM delivery_evidence
        WHERE channel = 'whatsapp' AND provider_message_id = ? AND outbound_message_id IS NULL`)
        .bind(providerMessageId).all();
      const evidenceRows = rows.results || [];
      if (!evidenceRows.length) return 0;
      const statements = evidenceRows.map(row => db.prepare(`INSERT OR IGNORE INTO delivery_evidence
        (evidence_id,channel,provider_message_id,provider_status,outbound_message_id,conversation_id,received_at,matched_at)
        VALUES(?,'whatsapp',?,?,?,?,?,?)`).bind(
          idGenerator.next(), providerMessageId, row.provider_status,
          outboundMessageId, conversationId, row.received_at, matchedAt
        ));
      await db.batch(statements);
      await db.prepare(`UPDATE inbound_events SET processing_status = 'STATUS_MATCHED'
        WHERE channel = 'whatsapp' AND provider_message_id = ?
          AND provider_event_type = 'outgoingMessageStatus' AND processing_status = 'STATUS_UNMATCHED'`)
        .bind(providerMessageId).run();
      return evidenceRows.length;
    }
  });
}
