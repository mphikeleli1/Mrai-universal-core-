export function createD1ProfileRepository(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Profile repository needs a database");

  return Object.freeze({
    async get(userId) {
      if (typeof userId !== "string" || !userId) throw new TypeError("User ID required");
      const row = await db.prepare(
        "SELECT preferred_name, name_asked, awaiting_name FROM user_profile WHERE user_id=?"
      ).bind(userId).first();
      if (!row) return null;
      return Object.freeze({
        preferredName: row.preferred_name ?? null,
        nameAsked: row.name_asked === 1,
        awaitingName: row.awaiting_name === 1
      });
    },

    // The prepare* methods return statements so the intake handler can save them
    // in the same database batch as the reply (all together or not at all).
    // Asking: remember that the name question was sent and the next message is the answer.
    prepareMarkAsked(userId, now) {
      return db.prepare(`INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at)
        VALUES(?,NULL,1,1,?,?)
        ON CONFLICT(user_id) DO UPDATE SET name_asked=1,awaiting_name=1,updated_at=excluded.updated_at`)
        .bind(userId, now, now);
    },

    prepareSetName(userId, name, now) {
      return db.prepare(`INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at)
        VALUES(?,?,1,0,?,?)
        ON CONFLICT(user_id) DO UPDATE SET preferred_name=excluded.preferred_name,name_asked=1,awaiting_name=0,updated_at=excluded.updated_at`)
        .bind(userId, name, now, now);
    },

    // The user skipped or ignored the question: stop waiting, never ask again by itself.
    prepareClearAwaiting(userId, now) {
      return db.prepare(`INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at)
        VALUES(?,NULL,1,0,?,?)
        ON CONFLICT(user_id) DO UPDATE SET name_asked=1,awaiting_name=0,updated_at=excluded.updated_at`)
        .bind(userId, now, now);
    },

    // Forgetting keeps name_asked=1 so mrAI does not ask again on its own.
    prepareForgetName(userId, now) {
      return db.prepare(`INSERT INTO user_profile(user_id,preferred_name,name_asked,awaiting_name,created_at,updated_at)
        VALUES(?,NULL,1,0,?,?)
        ON CONFLICT(user_id) DO UPDATE SET preferred_name=NULL,name_asked=1,awaiting_name=0,updated_at=excluded.updated_at`)
        .bind(userId, now, now);
    }
  });
}
