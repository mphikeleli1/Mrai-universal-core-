/** Test-only SQLite adapter for the Core protected-payload lifecycle. */
export function createSyntheticEncryptedPayloadRepository(db) {
  if (!db?.exec || !db?.prepare) throw new TypeError("An isolated SQLite database is required");
  db.exec(`CREATE TABLE IF NOT EXISTS synthetic_encrypted_payloads (
    payload_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, purpose TEXT NOT NULL,
    candidate_id TEXT NOT NULL, expires_at TEXT NOT NULL, record_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_synthetic_payload_owner ON synthetic_encrypted_payloads(owner_user_id,purpose,payload_id);`);
  const insert = db.prepare("INSERT INTO synthetic_encrypted_payloads(payload_id,owner_user_id,purpose,candidate_id,expires_at,record_json) VALUES(?,?,?,?,?,?)");
  const select = db.prepare("SELECT * FROM synthetic_encrypted_payloads WHERE payload_id=? AND owner_user_id=? AND purpose=?");
  const update = db.prepare("UPDATE synthetic_encrypted_payloads SET record_json=?,expires_at=? WHERE payload_id=? AND owner_user_id=? AND purpose=?");
  return Object.freeze({
    insert(record) {
      insert.run(record.payloadId, record.ownerUserId, record.purpose, record.candidateId,
        record.expiresAt, JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => key !== "candidateId" && key !== "expiresAt"))));
    },
    getOwned({ payloadId, ownerUserId, purpose }) {
      const row = select.get(payloadId, ownerUserId, purpose);
      return row ? Object.freeze({ ...JSON.parse(row.record_json), candidateId: row.candidate_id, expiresAt: row.expires_at }) : null;
    },
    replaceOwned({ payloadId, ownerUserId, purpose, record, expiresAt }) {
      return update.run(JSON.stringify(record), expiresAt, payloadId, ownerUserId, purpose).changes === 1;
    },
    raw(payloadId) {
      return db.prepare("SELECT record_json FROM synthetic_encrypted_payloads WHERE payload_id=?").get(payloadId)?.record_json ?? null;
    }
  });
}
