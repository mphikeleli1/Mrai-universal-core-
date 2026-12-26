export function createD1ChannelRouteRepository(db) {
  return Object.freeze({
    async findActiveByLookupHashes(lookupHashes) {
      if (!Array.isArray(lookupHashes) || lookupHashes.length < 1 || lookupHashes.length > 3) {
        throw new TypeError("One to three HMAC lookup hashes are required");
      }
      const pairs = lookupHashes.map(item => {
        if (!item || typeof item.lookupHash !== "string" || !item.lookupHash ||
            typeof item.keyId !== "string" || !/^[a-z0-9][a-z0-9-]{2,31}$/.test(item.keyId)) {
          throw new TypeError("Invalid HMAC lookup hash");
        }
        return [item.lookupHash, item.keyId];
      });
      const clauses = pairs.map(() => "(r.lookup_hash = ? AND r.lookup_key_id = ?)").join(" OR ");
      const parameters = pairs.flat();
      const row = await db.prepare(`
        SELECT r.route_id, r.owner_user_id, r.lookup_hash, r.lookup_key_id,
               p.payload_id AS address_payload_id, p.key_id AS payload_key_id,
               p.purpose AS address_purpose, p.algorithm, p.nonce_b64,
               p.ciphertext_b64, p.auth_tag_b64, r.status
        FROM channel_routes r
        JOIN identities i ON i.user_id = r.owner_user_id AND i.status = 'active'
        JOIN protected_payloads p ON p.payload_id = r.address_payload_id
          AND p.owner_user_id = r.owner_user_id
        WHERE r.channel = 'whatsapp' AND (${clauses})
          AND r.status = 'active'
        LIMIT 1
      `).bind(...parameters).first();
      return row && Object.freeze({
        routeId: row.route_id, ownerUserId: row.owner_user_id,
        lookupHash: row.lookup_hash, lookupKeyId: row.lookup_key_id,
        addressPayload: Object.freeze({
          payloadId: row.address_payload_id, ownerUserId: row.owner_user_id,
          purpose: row.address_purpose, keyId: row.payload_key_id,
          algorithm: row.algorithm, nonceB64: row.nonce_b64,
          ciphertextB64: row.ciphertext_b64, authTagB64: row.auth_tag_b64
        }),
        status: row.status
      });
    },

    async getActiveAddressForOwner(ownerUserId) {
      if (typeof ownerUserId !== "string" || !ownerUserId) throw new TypeError("Owner identity is required");
      const row = await db.prepare(`
        SELECT p.payload_id, p.owner_user_id, p.purpose, p.key_id, p.algorithm,
               p.nonce_b64, p.ciphertext_b64, p.auth_tag_b64
        FROM channel_routes r
        JOIN identities i ON i.user_id = r.owner_user_id AND i.status = 'active'
        JOIN protected_payloads p ON p.payload_id = r.address_payload_id
          AND p.owner_user_id = r.owner_user_id
        WHERE r.channel = 'whatsapp' AND r.owner_user_id = ? AND r.status = 'active'
        LIMIT 1
      `).bind(ownerUserId).first();
      return row && Object.freeze({
        payloadId: row.payload_id, ownerUserId: row.owner_user_id,
        purpose: row.purpose, keyId: row.key_id, algorithm: row.algorithm,
        nonceB64: row.nonce_b64, ciphertextB64: row.ciphertext_b64,
        authTagB64: row.auth_tag_b64
      });
    }
  });
}