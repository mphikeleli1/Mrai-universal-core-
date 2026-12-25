export function createD1IdempotencyRepository(db) {
  return {
    async claim(claim) {
      let old = await db.prepare("SELECT * FROM idempotency_records WHERE idempotency_key=?")
        .bind(claim.key).first();
      if (!old) {
        try {
          await db.prepare(`INSERT INTO idempotency_records
            (idempotency_key,owner_user_id,operation,request_hash,status,lease_token,lease_expires_at,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?)`).bind(claim.key,claim.ownerUserId,claim.operation,claim.requestHash,
            "leased",claim.leaseToken,claim.leaseExpiresAt,claim.now,claim.now).run();
        } catch (error) {
          old = await db.prepare("SELECT * FROM idempotency_records WHERE idempotency_key=?")
            .bind(claim.key).first();
          if (!old) throw error;
        }
      }
      if (old && old.status !== "completed" && old.owner_user_id === claim.ownerUserId &&
          old.operation === claim.operation && old.request_hash === claim.requestHash &&
          Date.parse(old.lease_expires_at) <= Date.parse(claim.now)) {
        const updated = await db.prepare(`UPDATE idempotency_records
          SET status='leased',lease_token=?,lease_expires_at=?,updated_at=?
          WHERE idempotency_key=? AND lease_expires_at=? AND status!='completed'
            AND owner_user_id=? AND operation=? AND request_hash=?`)
          .bind(claim.leaseToken,claim.leaseExpiresAt,claim.now,claim.key,old.lease_expires_at,
            claim.ownerUserId,claim.operation,claim.requestHash).run();
        if (updated.meta?.changes === 1) {
          return { ownerUserId:old.owner_user_id,operation:old.operation,requestHash:old.request_hash,
            status:"leased",leaseToken:claim.leaseToken,leaseExpiresAt:claim.leaseExpiresAt };
        }
      }
      const row = await db.prepare("SELECT * FROM idempotency_records WHERE idempotency_key=?")
        .bind(claim.key).first();
      return { ownerUserId:row.owner_user_id,operation:row.operation,requestHash:row.request_hash,
        status:row.status,leaseToken:row.lease_token,leaseExpiresAt:row.lease_expires_at,
        responsePayloadId:row.response_payload_id };
    },
    async complete({ key, leaseToken, responsePayloadId, now }) {
      const result = await db.prepare(`UPDATE idempotency_records
        SET status='completed',response_payload_id=?,updated_at=?
        WHERE idempotency_key=? AND lease_token=? AND status='leased' AND lease_expires_at>?`)
        .bind(responsePayloadId,now,key,leaseToken,now).run();
      if (result.meta?.changes !== 1) {
        throw Object.assign(new Error("Idempotency lease lost or expired"), { code: "LEASE_EXPIRED" });
      }
      return true;
    }
  };
}
