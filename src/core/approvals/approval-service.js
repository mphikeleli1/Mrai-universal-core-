export function createApprovalService({ repository, clock, idGenerator, hash }) {
  if (!repository?.create || !repository?.get || !repository?.supersedeForTask ||
      !clock?.now || !idGenerator?.next || !hash?.digest) throw new TypeError("Approval service ports missing");
  return {
    async request({ taskId, ownerUserId, planHash, presentedSummary }) {
      if (!taskId || !ownerUserId || !planHash || typeof presentedSummary !== "string" || !presentedSummary.trim()) {
        throw new TypeError("Approval request incomplete");
      }
      const now = clock.now();
      await repository.supersedeForTask(taskId, ownerUserId, now);
      const approval = {
        approvalId: idGenerator.next(), taskId, ownerUserId, planHash,
        requestNonce: idGenerator.next(), presentedSummaryHash: await hash.digest(presentedSummary),
        status: "pending", createdAt: now,
        expiresAt: new Date(Date.parse(now) + 10 * 60 * 1000).toISOString()
      };
      await repository.create(approval);
      return approval;
    },
    async decide({ approvalId, ownerUserId, requestNonce, presentedSummaryHash, decision, currentPlanHash }) {
      const approval = await repository.get(approvalId, ownerUserId);
      if (!approval || approval.status !== "pending" || Date.parse(approval.expiresAt) <= Date.parse(clock.now())) {
        throw Object.assign(new Error("Approval is no longer pending or has expired"), { code: "APPROVAL_EXPIRED" });
      }
      if (approval.requestNonce !== requestNonce || approval.presentedSummaryHash !== presentedSummaryHash) {
        throw Object.assign(new Error("Approval confirmation did not match the displayed request"), { code: "NOT_AUTHORIZED" });
      }
      if (approval.planHash !== currentPlanHash) {
        throw Object.assign(new Error("The plan changed; review it again"), { code: "PLAN_CHANGED" });
      }
      if (!["approved", "rejected"].includes(decision)) throw new TypeError("Decision must be explicit");
      // This is evidence for the Core transition. Persistence happens only in the
      // same D1 batch as the task state change and immutable event insert.
      return { ...approval, status: decision, decisionAt: clock.now() };
    }
  };
}
