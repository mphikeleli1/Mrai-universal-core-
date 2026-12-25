export function createD1ApprovalRepository(db) {
  return {
    async supersedeForTask(taskId, ownerUserId, now) {
      await db.prepare("UPDATE approvals SET status='superseded',decided_at=? WHERE task_id=? AND owner_user_id=? AND status='pending'")
        .bind(now, taskId, ownerUserId).run();
    },
    async create(a) {
      await db.prepare(`INSERT INTO approvals
        (approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(a.approvalId, a.taskId, a.ownerUserId, a.planHash,
        a.requestNonce, a.presentedSummaryHash, a.status, a.createdAt, a.expiresAt).run();
    },
    async get(id, owner) {
      const r = await db.prepare("SELECT * FROM approvals WHERE approval_id=? AND owner_user_id=?")
        .bind(id, owner).first();
      return r && {
        approvalId: r.approval_id, taskId: r.task_id, ownerUserId: r.owner_user_id,
        planHash: r.plan_hash, requestNonce: r.request_nonce,
        presentedSummaryHash: r.presented_summary_hash, status: r.status,
        createdAt: r.created_at, expiresAt: r.expires_at, decidedAt: r.decided_at
      };
    }
  };
}
