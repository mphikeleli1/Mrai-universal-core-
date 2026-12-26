export function createD1ChannelRouteRepository(db) {
  return Object.freeze({
    async findActiveByLookupHash(lookupHash) {
      const row = await db.prepare(`
        SELECT r.route_id, r.owner_user_id, r.lookup_hash, r.lookup_key_id,
               p.key_id AS payload_key_id, r.status
        FROM channel_routes r
        JOIN protected_payloads p ON p.payload_id = r.address_payload_id
        WHERE r.channel = 'whatsapp' AND r.lookup_hash = ? AND r.status = 'active'
        LIMIT 1
      `).bind(lookupHash).first();
      return row && Object.freeze({
        routeId: row.route_id, ownerUserId: row.owner_user_id,
        lookupHash: row.lookup_hash, lookupKeyId: row.lookup_key_id,
        payloadKeyId: row.payload_key_id, status: row.status
      });
    }
  });
}
