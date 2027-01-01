import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { buildPrivateCvDraft, renderPrivateCvDraft } from "../src/core/jobs/cv-draft.js";
import { evaluatePrivateCvReviewResponse } from "../src/core/jobs/cv-review-decision.js";
import { preparePrivateApplicationPackage } from "../src/core/jobs/application-preparation.js";
import {
  createCandidateApplicationApprovalRequest,
  evaluateCandidateApplicationApproval,
  evaluateApplicationPreSubmission,
  createApplicationLifecycle,
  transitionApplicationLifecycle
} from "../src/core/jobs/application-lifecycle.js";

const T0 = "2027-01-01T12:00:00.000Z";
const T1 = "2027-01-01T12:05:00.000Z";
const T2 = "2027-01-01T12:06:00.000Z";
const EXPIRY = "2027-01-01T12:15:00.000Z";
const PHONE = "+27820000001";

function vacancy(overrides = {}) {
  return {
    id: "vacancy-synthetic-019", title: "Retail Assistant", employer: "Example Retail (Pty) Ltd",
    location: "Johannesburg", sourceType: "OFFICIAL_EMPLOYER",
    sourceUrl: "https://example.org/careers/retail-assistant",
    employerCareersUrl: "https://example.org/careers",
    applicationUrl: "https://example.org/apply/retail-assistant",
    authorityEvidenceUrl: "https://example.org/about", authorityConfirmed: true,
    listingStatus: "OPEN", publishedAt: "2026-12-31T08:00:00Z",
    closingAt: "2027-01-31T23:59:00Z", checkedAt: "2027-01-01T11:30:00Z",
    feeRequired: false, sensitiveCredentialsRequested: false,
    description: "Synthetic vacancy fixture.", ...overrides
  };
}
function packageResult() {
  const cvDraft = buildPrivateCvDraft({
    name: "Synthetic Candidate",
    workHistory: [{ role: "Store assistant", description: "Handled stock and customers." }],
    education: [{ qualification: "Grade 12" }],
    skills: [{ text: "Customer service", origin: "candidate" }]
  });
  const cvReview = evaluatePrivateCvReviewResponse(cvDraft, "confirm_correct", renderPrivateCvDraft(cvDraft));
  return preparePrivateApplicationPackage({
    candidateId: "candidate-synthetic-019", candidateName: "Synthetic Candidate",
    candidateConfirmedCv: true, cvDraft, cvReview, vacancyRecord: vacancy(),
    asOf: T0, applicationQuestions: [{ id: "availability", prompt: "When can you start?", required: true }],
    candidateAnswers: [{ questionId: "availability", answer: "After two weeks." }],
    coverLetterStatements: ["I enjoy helping customers."]
  });
}
async function request(overrides = {}) {
  const prepared = packageResult();
  const approvalRequest = await createCandidateApplicationApprovalRequest({
    requestId: "approval-request-019", applicationId: "application-synthetic-019",
    candidateId: "candidate-synthetic-019", candidatePhoneE164: PHONE,
    applicationPackage: prepared.package, displayedPackageText: prepared.renderedText,
    requestedAt: T0, expiresAt: EXPIRY, ...overrides
  }, webcrypto);
  return { prepared, approvalRequest };
}
function approvalFor(applicationId, candidateId, packageFingerprint) {
  return { status: "APPROVED_FOR_SIMULATION_ONLY", requestId: "synthetic-request", applicationId, candidateId,
    candidatePhoneE164: PHONE, packageFingerprint, approvedAt: T1, expiresAt: EXPIRY,
    approvalPhrase: "approved", liveMessageSent: false, liveSubmissionAllowed: false };
}
function reply(overrides = {}) {
  return { fromPhoneE164: PHONE, text: "approved", receivedAt: T1, ...overrides };
}
async function approvedFixture() {
  const f = await request();
  const approval = await evaluateCandidateApplicationApproval({
    request: f.approvalRequest, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText, reply: reply(), asOf: T2
  }, webcrypto);
  return { ...f, approval };
}

test("creates a pending approval request bound to exact displayed package and candidate number", async () => {
  const f = await request();
  assert.equal(f.approvalRequest.status, "PENDING");
  assert.equal(f.approvalRequest.candidatePhoneE164, PHONE);
  assert.equal(f.approvalRequest.requiredReply, "approved");
  assert.equal(f.approvalRequest.liveMessageSent, false);
  assert.equal(f.approvalRequest.liveSubmissionAllowed, false);
  assert.equal(f.approvalRequest.channel, "SIMULATED_WHATSAPP_ONLY");
});

test("accepts only the exact approved phrase from the bound number before expiry", async () => {
  const f = await request();
  const result = await evaluateCandidateApplicationApproval({
    request: f.approvalRequest, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText, reply: reply(), asOf: T2
  }, webcrypto);
  assert.equal(result.status, "APPROVED_FOR_SIMULATION_ONLY");
  assert.equal(result.liveSubmissionAllowed, false);
  assert.equal(result.liveMessageSent, false);
  assert.equal(result.expiresAt, EXPIRY);
});

test("rejects a reply from another number and does not accept YES or extra wording", async () => {
  const f = await request();
  const base = { request: f.approvalRequest, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText, asOf: T2 };
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, reply: reply({ fromPhoneE164: "+27820000002" }) }, webcrypto)).reason, "WRONG_CANDIDATE_NUMBER");
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, reply: reply({ text: "YES" }) }, webcrypto)).reason, "EXPLICIT_APPROVAL_PHRASE_REQUIRED");
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, reply: reply({ text: "approved please submit" }) }, webcrypto)).reason, "EXPLICIT_APPROVAL_PHRASE_REQUIRED");
});

test("expiry takes precedence at the exact deadline and late evaluation", async () => {
  const f = await request();
  const base = { request: f.approvalRequest, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText };
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, reply: reply({ receivedAt: EXPIRY }), asOf: EXPIRY }, webcrypto)).reason, "REQUEST_EXPIRED");
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, reply: reply(), asOf: EXPIRY }, webcrypto)).reason, "REQUEST_EXPIRED");
});

test("rejects changed package text, another candidate and package tampering", async () => {
  const f = await request();
  const base = { request: f.approvalRequest, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText, reply: reply(), asOf: T2 };
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, displayedPackageText: base.displayedPackageText + " changed" }, webcrypto)).reason, "DISPLAYED_PACKAGE_MISMATCH");
  const changed = { ...f.prepared.package, candidateId: "candidate-other" };
  assert.equal((await evaluateCandidateApplicationApproval({ ...base, applicationPackage: changed }, webcrypto)).reason, "PACKAGE_OWNER_OR_STATE_MISMATCH");
  await assert.rejects(createCandidateApplicationApprovalRequest({
    requestId: "r2", applicationId: "a2", candidateId: "candidate-synthetic-019",
    candidatePhoneE164: PHONE, applicationPackage: f.prepared.package,
    displayedPackageText: base.displayedPackageText + " altered", requestedAt: T0, expiresAt: EXPIRY
  }, webcrypto), /exact displayed/u);
});

test("requires a canonical E.164 candidate number and an expiry after request", async () => {
  const f = packageResult();
  const base = { requestId: "r", applicationId: "a", candidateId: "candidate-synthetic-019",
    applicationPackage: f.package, displayedPackageText: f.renderedText, requestedAt: T0, expiresAt: EXPIRY };
  await assert.rejects(createCandidateApplicationApprovalRequest({ ...base, candidatePhoneE164: "0820000001" }, webcrypto), /E.164/u);
  await assert.rejects(createCandidateApplicationApprovalRequest({ ...base, candidatePhoneE164: PHONE, expiresAt: T0 }, webcrypto), /after request/u);
});

test("pre-submission gate rechecks vacancy and remains simulation-only", async () => {
  const f = await approvedFixture();
  const input = { applicationId: "application-synthetic-019", candidateId: "candidate-synthetic-019",
    candidatePhoneE164: PHONE, applicationPackage: f.prepared.package,
    displayedPackageText: f.prepared.renderedText, approval: f.approval,
    vacancyRecord: vacancy(), asOf: T2, lifecycleStatus: "APPROVED_FOR_SIMULATION_ONLY" };
  const ready = await evaluateApplicationPreSubmission(input, webcrypto);
  assert.equal(ready.status, "READY_FOR_SIMULATED_HANDOFF_ONLY");
  assert.equal(ready.readyForSimulatedHandoff, true);
  assert.equal(ready.liveSubmissionAllowed, false);
  assert.equal(ready.executionPerformed, false);
  assert.equal((await evaluateApplicationPreSubmission({ ...input, lifecycleStatus: "PAUSED" }, webcrypto)).reason, "APPLICATION_NOT_ACTIVE");
  assert.equal((await evaluateApplicationPreSubmission({ ...input, vacancyRecord: vacancy({ checkedAt: "2026-12-31T00:00:00Z" }) }, webcrypto)).reason, "VACANCY_NOT_VERIFIED_OPEN");
  assert.equal((await evaluateApplicationPreSubmission({ ...input, vacancyRecord: vacancy({ id: "different-vacancy-020" }) }, webcrypto)).reason, "VACANCY_IDENTITY_MISMATCH");
  assert.equal((await evaluateApplicationPreSubmission({ ...input, vacancyRecord: vacancy({ applicationUrl: "https://example.org/apply/different-role" }) }, webcrypto)).reason, "VACANCY_IDENTITY_MISMATCH");
  assert.equal((await evaluateApplicationPreSubmission({ ...input, asOf: EXPIRY }, webcrypto)).reason, "APPROVAL_EXPIRED");
});

test("lifecycle enforces ownership and idempotent action IDs", () => {
  const initial = createApplicationLifecycle({ applicationId: "app-1", candidateId: "candidate-1", packageFingerprint: "abc", createdAt: T0 });
  const action = { actionId: "action-1", action: "REQUEST_APPROVAL", actorCandidateId: "candidate-1", occurredAt: T1, outcome: null, evidenceClass: null, approval: null };
  const waiting = transitionApplicationLifecycle(initial, action);
  assert.equal(waiting.status, "AWAITING_APPROVAL");
  assert.equal(transitionApplicationLifecycle(waiting, action), waiting);
  assert.throws(() => transitionApplicationLifecycle(waiting, { ...action, action: "WITHDRAW" }), /already used/u);
  assert.throws(() => transitionApplicationLifecycle(initial, { ...action, actorCandidateId: "someone-else" }), /ownership/u);
});

test("candidate can pause and resume an application without losing its prior state", () => {
  const initial = createApplicationLifecycle({ applicationId: "app-2", candidateId: "candidate-2", packageFingerprint: "abc", createdAt: T0 });
  const waiting = transitionApplicationLifecycle(initial, { actionId: "a1", action: "REQUEST_APPROVAL", actorCandidateId: "candidate-2", occurredAt: T1, outcome: null, evidenceClass: null, approval: null });
  const paused = transitionApplicationLifecycle(waiting, { actionId: "a2", action: "PAUSE", actorCandidateId: "candidate-2", occurredAt: T2, outcome: null, evidenceClass: null, approval: null });
  const resumed = transitionApplicationLifecycle(paused, { actionId: "a3", action: "RESUME", actorCandidateId: "candidate-2", occurredAt: EXPIRY, outcome: null, evidenceClass: null, approval: null });
  assert.equal(paused.status, "PAUSED");
  assert.equal(resumed.status, "AWAITING_APPROVAL");
});

test("withdrawal after approval invalidates approval and cancels queued work", () => {
  let state = createApplicationLifecycle({ applicationId: "app-3", candidateId: "candidate-3", packageFingerprint: "abc", createdAt: T0 });
  const apply = (id, action) => { state = transitionApplicationLifecycle(state, { actionId: id, action, actorCandidateId: "candidate-3", occurredAt: T1, outcome: null, evidenceClass: null, approval: action === "APPROVE" ? approvalFor("app-3", "candidate-3", "abc") : null }); };
  apply("a1", "REQUEST_APPROVAL"); apply("a2", "APPROVE"); apply("a3", "QUEUE");
  assert.equal(state.status, "QUEUED");
  apply("a4", "WITHDRAW");
  assert.equal(state.status, "WITHDRAWN");
  assert.equal(state.approvalStatus, "INVALIDATED");
  assert.equal(state.queueStatus, "CANCELLED");
  assert.equal(state.submission, "NOT_SUBMITTED");
});

test("queued applications can be cancelled and outcome evidence is explicitly labelled", () => {
  let state = createApplicationLifecycle({ applicationId: "app-4", candidateId: "candidate-4", packageFingerprint: "abc", createdAt: T0 });
  const apply = (id, action, outcome = null, evidenceClass = null) => { state = transitionApplicationLifecycle(state, { actionId: id, action, actorCandidateId: "candidate-4", occurredAt: T1, outcome, evidenceClass, approval: action === "APPROVE" ? approvalFor("app-4", "candidate-4", "abc") : null }); };
  apply("a1", "REQUEST_APPROVAL"); apply("a2", "APPROVE"); apply("a3", "QUEUE");
  assert.throws(() => apply("a4", "RECORD_OUTCOME", "INTERVIEW", "UNLABELLED"), /evidence class/u);
  apply("a5", "RECORD_OUTCOME", "INTERVIEW", "CANDIDATE_REPORTED");
  assert.deepEqual(state.outcomes[0], { outcome: "INTERVIEW", evidenceClass: "CANDIDATE_REPORTED", occurredAt: T1 });
  apply("a6", "CANCEL_QUEUED");
  assert.equal(state.status, "CANCELLED");
  assert.equal(state.queueStatus, "CANCELLED");
  assert.equal(state.submission, "NOT_SUBMITTED");
});
