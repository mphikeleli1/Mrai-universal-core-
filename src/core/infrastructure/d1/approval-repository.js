export function createD1ApprovalRepository(db) {
  return {
    async supersedeForTask(taskId, ownerUserId, now) {
      await db.prepare("UPDATE approvals SET status='superseded',decided_at=? WHERE task_id=? AND owner_user_id=? AND status IN ('pending','approved')")
        .bind(now, taskId, ownerUserId).run();
    },
    async create(approval) {
      await db.prepare(`INSERT INTO approvals
        (approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(
        approval.approvalId,approval.taskId,approval.ownerUserId,approval.planHash,
        approval.requestNonce,approval.presentedSummaryHash,approval.status,
        approval.createdAt,approval.expiresAt).run();
    },
    async get(id, owner) {
      const row = await db.prepare("SELECT * FROM approvals WHERE approval_id=? AND owner_user_id=?")
        .bind(id, owner).first();
      return row && {
        approvalId:row.approval_id,taskId:row.task_id,ownerUserId:row.owner_user_id,
        planHash:row.plan_hash,requestNonce:row.request_nonce,
        presentedSummaryHash:row.presented_summary_hash,status:row.status,
        createdAt:row.created_at,expiresAt:row.expires_at,decidedAt:row.decided_at
      };
    }
  };
}
