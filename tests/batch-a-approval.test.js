import test from "node:test";
import assert from "node:assert/strict";
import { createApprovalService } from "../src/core/approvals/approval-service.js";

test("approval evidence is nonce-, summary-, plan- and expiry-bound without a separate persistence write", async () => {
  let stored = null;
  let now = "2026-12-25T10:00:00.000Z";
  const repository = {
    supersedeForTask: async () => {},
    create: async approval => { stored = approval; },
    get: async () => stored
  };
  const service = createApprovalService({
    repository, clock: { now: () => now },
    idGenerator: { next: (() => { let n = 0; return () => String(++n); })() },
    hash: { digest: async value => "hash:" + value }
  });
  const approval = await service.request({
    taskId: "task", ownerUserId: "user", planHash: "plan-1", presentedSummary: "Send invoice"
  });
  await assert.rejects(() => service.decide({
    approvalId: approval.approvalId, ownerUserId: "user", requestNonce: approval.requestNonce,
    presentedSummaryHash: "wrong", decision: "approved", currentPlanHash: "plan-1"
  }), { code: "NOT_AUTHORIZED" });
  await assert.rejects(() => service.decide({
    approvalId: approval.approvalId, ownerUserId: "user", requestNonce: approval.requestNonce,
    presentedSummaryHash: approval.presentedSummaryHash, decision: "approved", currentPlanHash: "changed"
  }), { code: "PLAN_CHANGED" });
  const evidence = await service.decide({
    approvalId: approval.approvalId, ownerUserId: "user", requestNonce: approval.requestNonce,
    presentedSummaryHash: approval.presentedSummaryHash, decision: "approved", currentPlanHash: "plan-1"
  });
  assert.equal(evidence.status, "approved");
  assert.equal(stored.status, "pending", "approval is persisted only with the task transition");
  now = "2026-12-25T10:11:00.000Z";
  await assert.rejects(() => service.decide({
    approvalId: approval.approvalId, ownerUserId: "user", requestNonce: approval.requestNonce,
    presentedSummaryHash: approval.presentedSummaryHash, decision: "approved", currentPlanHash: "plan-1"
  }), { code: "APPROVAL_EXPIRED" });
});
