export function createD1ChannelConversationRepository(db) {
  return Object.freeze({
    async findOrCreateActive({ ownerUserId, channel, conversationId, at }) {
      const selectActive = () => db.prepare(`
        SELECT conversation_id, owner_user_id, channel, status, created_at, updated_at, version
        FROM conversations WHERE owner_user_id = ? AND channel = ? AND status = 'active'
        LIMIT 1
      `).bind(ownerUserId, channel).first();
      let row = await selectActive();
      if (!row) {
        await db.prepare(`
          INSERT OR IGNORE INTO conversations
            (conversation_id, owner_user_id, channel, status, created_at, updated_at, version)
          VALUES (?, ?, ?, 'active', ?, ?, 1)
        `).bind(conversationId, ownerUserId, channel, at, at).run();
        row = await selectActive();
      }
      if (!row) throw new Error("CONVERSATION_CREATE_FAILED");
      return Object.freeze({
        conversationId: row.conversation_id, ownerUserId: row.owner_user_id,
        channel: row.channel, status: row.status, createdAt: row.created_at,
        updatedAt: row.updated_at, version: row.version
      });
    }
  });
}
