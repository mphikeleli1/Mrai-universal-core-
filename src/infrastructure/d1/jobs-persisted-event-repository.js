/**
 * Resolves an interpretation to the exact persisted WhatsApp inbound event
 * and the same active route that authorised ingress. All joins are performed
 * in one read; missing or revoked links return null.
 */
export function createD1JobsPersistedEventRepository(db) {
  if (!db?.prepare) throw new TypeError("D1 binding with prepare support required");
  return Object.freeze({
    async getForInterpretation(interpretationId) {
      if (typeof interpretationId !== "string" || !interpretationId.trim()) {
        throw new TypeError("Interpretation ID is required");
      }
      const row = await db.prepare(`
        SELECT i.interpretation_id, i.owner_user_id,
          e.event_id, e.channel, e.provider_event_type, e.owner_user_id AS event_owner_user_id,
          e.conversation_id, e.payload_id, e.route_id, e.received_at,
          c.status AS conversation_status,
          ident.status AS identity_status,
          r.status AS route_status, r.owner_user_id AS route_owner_user_id,
          p.payload_id AS sealed_payload_id, p.owner_user_id AS payload_owner_user_id,
          p.purpose, p.key_id, p.algorithm, p.nonce_b64, p.ciphertext_b64, p.auth_tag_b64
        FROM interpretations i
        JOIN interpretation_jobs j
          ON j.job_id=i.job_id AND j.owner_user_id=i.owner_user_id AND j.status='DONE'
        JOIN inbound_events e
          ON e.event_id=j.inbound_event_id AND e.owner_user_id=i.owner_user_id
        JOIN identities ident
          ON ident.user_id=i.owner_user_id AND ident.status='active'
        JOIN conversations c
          ON c.conversation_id=e.conversation_id AND c.owner_user_id=e.owner_user_id
          AND c.channel='whatsapp' AND c.status='active'
        JOIN channel_routes r
          ON r.route_id=e.route_id AND r.channel='whatsapp'
          AND r.status='active' AND r.owner_user_id=e.owner_user_id
        JOIN protected_payloads p
          ON p.payload_id=e.payload_id AND p.owner_user_id=e.owner_user_id
          AND p.purpose='whatsapp-inbound'
        WHERE i.interpretation_id=?
          AND e.channel='whatsapp'
          AND e.provider_event_type='incomingMessageReceived'
          AND e.route_id IS NOT NULL
        LIMIT 1
      `).bind(interpretationId).first();
      if (!row || row.owner_user_id !== row.event_owner_user_id ||
          row.owner_user_id !== row.route_owner_user_id ||
          row.owner_user_id !== row.payload_owner_user_id ||
          row.sealed_payload_id !== row.payload_id) return null;
      return Object.freeze({
        interpretationId: row.interpretation_id,
        ownerUserId: row.owner_user_id,
        inboundEventId: row.event_id,
        channel: row.channel,
        providerEventType: row.provider_event_type,
        conversationId: row.conversation_id,
        routeId: row.route_id,
        receivedAt: row.received_at,
        sealed: Object.freeze({
          payloadId: row.sealed_payload_id, ownerUserId: row.payload_owner_user_id,
          purpose: row.purpose, keyId: row.key_id, algorithm: row.algorithm,
          nonceB64: row.nonce_b64, ciphertextB64: row.ciphertext_b64,
          authTagB64: row.auth_tag_b64
        })
      });
    }
  });
}
