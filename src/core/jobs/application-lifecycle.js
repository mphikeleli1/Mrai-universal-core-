import { sha256Hex } from "../security/canonical-json.js";
import { evaluateVacancyEvidence } from "./vacancy-discovery.js";
import { renderPrivateApplicationPackage } from "./application-preparation.js";

const PHONE = /^\+[1-9]\d{7,14}$/u;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const OUTCOMES = Object.freeze(["SUBMITTED", "ACKNOWLEDGED", "INTERVIEW", "REJECTED", "OTHER"]);
const EVIDENCE = Object.freeze(["VERIFIED", "CANDIDATE_REPORTED", "SIMULATED"]);
const ACTIONS = Object.freeze(["REQUEST_APPROVAL", "APPROVE", "PAUSE", "RESUME", "QUEUE", "CANCEL_QUEUED", "WITHDRAW", "RECORD_OUTCOME"]);

function exactRecord(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " is invalid");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " is invalid");
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !keys.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError(label + " has an unexpected field");
  }
  for (const key of keys) if (!Object.hasOwn(value, key)) throw new TypeError(label + " is missing " + key);
}
function boundedText(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value.trim();
}
function canonicalTime(value, label) {
  if (typeof value !== "string" || !ISO.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) throw new TypeError(label + " must be a canonical UTC ISO timestamp");
  return Date.parse(value);
}
function phone(value, label) {
  if (typeof value !== "string" || !PHONE.test(value)) throw new TypeError(label + " must be E.164 format");
  return value;
}
function freeze(value) {
  if (Array.isArray(value)) value.forEach(freeze);
  else if (value && typeof value === "object") Object.values(value).forEach(freeze);
  return value && typeof value === "object" ? Object.freeze(value) : value;
}
async function fingerprint(applicationId, candidateId, packageText, cryptoImpl) {
  return sha256Hex({ applicationId, candidateId, packageText }, cryptoImpl);
}

/**
 * Creates a synthetic approval request bound to one candidate number and the
 * exact Core-rendered JOB-018 package. The caller supplies an explicit expiry;
 * this helper does not choose a live approval lifetime or send a message.
 */
export async function createCandidateApplicationApprovalRequest(input, cryptoImpl = globalThis.crypto) {
  exactRecord(input, ["requestId", "applicationId", "candidateId", "candidatePhoneE164",
    "applicationPackage", "displayedPackageText", "requestedAt", "expiresAt"], "Approval request input");
  const requestId = boundedText(input.requestId, 100, "Request ID");
  const applicationId = boundedText(input.applicationId, 100, "Application ID");
  const candidateId = boundedText(input.candidateId, 100, "Candidate ID");
  const candidatePhoneE164 = phone(input.candidatePhoneE164, "Candidate phone");
  const requested = canonicalTime(input.requestedAt, "Request time");
  const expires = canonicalTime(input.expiresAt, "Expiry time");
  if (expires <= requested) throw new TypeError("Approval expiry must be after request time");
  if (input.applicationPackage.candidateId !== candidateId) throw new Error("Application package belongs to another candidate");
  if (input.applicationPackage.submission !== "NOT_SUBMITTED") throw new Error("Application package is not private and unsubmitted");
  const rendered = renderPrivateApplicationPackage(input.applicationPackage);
  if (typeof input.displayedPackageText !== "string" || input.displayedPackageText !== rendered) {
    throw new Error("Approval request must bind to the exact displayed application package");
  }
  const packageFingerprint = await fingerprint(applicationId, candidateId, rendered, cryptoImpl);
  return freeze({
    version: 1, kind: "synthetic_candidate_application_approval",
    requestId, applicationId, candidateId, candidatePhoneE164,
    packageFingerprint, requestedAt: input.requestedAt, expiresAt: input.expiresAt,
    requiredReply: "approved", status: "PENDING",
    channel: "SIMULATED_WHATSAPP_ONLY",
    liveMessageSent: false, liveSubmissionAllowed: false
  });
}

/**
 * Evaluates a simulated inbound WhatsApp reply. Only the exact phrase
 * "approved", from the bound candidate number and before expiry, is accepted.
 * This is synthetic evidence only and never authorises execution.
 */
export async function evaluateCandidateApplicationApproval(input, cryptoImpl = globalThis.crypto) {
  exactRecord(input, ["request", "applicationPackage", "displayedPackageText", "reply", "asOf"], "Approval evaluation input");
  const req = input.request;
  exactRecord(req, ["version", "kind", "requestId", "applicationId", "candidateId", "candidatePhoneE164",
    "packageFingerprint", "requestedAt", "expiresAt", "requiredReply", "status", "channel",
    "liveMessageSent", "liveSubmissionAllowed"], "Approval request");
  const now = canonicalTime(input.asOf, "Evaluation time");
  const received = input.reply;
  exactRecord(received, ["fromPhoneE164", "text", "receivedAt"], "Simulated reply");
  const receivedAt = canonicalTime(received.receivedAt, "Reply time");
  const reject = reason => freeze({ status: "REJECTED", reason, liveSubmissionAllowed: false });
  if (req.version !== 1 || req.kind !== "synthetic_candidate_application_approval" ||
      req.channel !== "SIMULATED_WHATSAPP_ONLY" || req.liveMessageSent !== false ||
      req.liveSubmissionAllowed !== false || req.requiredReply !== "approved") return reject("INVALID_REQUEST");
  if (req.status !== "PENDING") return reject("REQUEST_NOT_PENDING");
  if (receivedAt < canonicalTime(req.requestedAt, "Request time")) return reject("REPLY_PRECEDES_REQUEST");
  if (receivedAt >= canonicalTime(req.expiresAt, "Expiry time") || now >= canonicalTime(req.expiresAt, "Expiry time")) return reject("REQUEST_EXPIRED");
  if (receivedAt > now) return reject("REPLY_FROM_FUTURE");
  if (received.fromPhoneE164 !== req.candidatePhoneE164) return reject("WRONG_CANDIDATE_NUMBER");
  if (typeof received.text !== "string" || received.text.trim() !== "approved") return reject("EXPLICIT_APPROVAL_PHRASE_REQUIRED");
  if (input.applicationPackage.candidateId !== req.candidateId ||
      input.applicationPackage.submission !== "NOT_SUBMITTED") return reject("PACKAGE_OWNER_OR_STATE_MISMATCH");
  const rendered = renderPrivateApplicationPackage(input.applicationPackage);
  if (input.displayedPackageText !== rendered) return reject("DISPLAYED_PACKAGE_MISMATCH");
  const actual = await fingerprint(req.applicationId, req.candidateId, rendered, cryptoImpl);
  if (actual !== req.packageFingerprint) return reject("PACKAGE_CHANGED");
  return freeze({
    status: "APPROVED_FOR_SIMULATION_ONLY",
    requestId: req.requestId, applicationId: req.applicationId, candidateId: req.candidateId,
    candidatePhoneE164: req.candidatePhoneE164, packageFingerprint: actual, expiresAt: req.expiresAt,
    approvedAt: received.receivedAt, approvalPhrase: "approved",
    liveMessageSent: false, liveSubmissionAllowed: false
  });
}

/**
 * Last synthetic gate before a hypothetical handoff. It re-evaluates vacancy
 * evidence and binds approval to the exact package. It can report readiness
 * for a simulated handoff only; no sender or portal executor exists here.
 */
export async function evaluateApplicationPreSubmission(input, cryptoImpl = globalThis.crypto) {
  exactRecord(input, ["applicationId", "candidateId", "candidatePhoneE164", "applicationPackage",
    "displayedPackageText", "approval", "vacancyRecord", "asOf", "lifecycleStatus"], "Pre-submission input");
  const fail = reason => freeze({ status: "BLOCKED", reason, readyForSimulatedHandoff: false, liveSubmissionAllowed: false });
  if (input.lifecycleStatus === "PAUSED" || input.lifecycleStatus === "WITHDRAWN" ||
      input.lifecycleStatus === "CANCELLED") return fail("APPLICATION_NOT_ACTIVE");
  if (input.applicationPackage.candidateId !== input.candidateId ||
      input.applicationPackage.submission !== "NOT_SUBMITTED") return fail("PACKAGE_OWNER_OR_STATE_MISMATCH");
  phone(input.candidatePhoneE164, "Candidate phone");
  const rendered = renderPrivateApplicationPackage(input.applicationPackage);
  if (rendered !== input.displayedPackageText) return fail("DISPLAYED_PACKAGE_MISMATCH");
  const evidence = evaluateVacancyEvidence(input.vacancyRecord, input.asOf);
  if (evidence.status !== "VERIFIED_OPEN" || !evidence.canRecommendAsOpen) return fail("VACANCY_NOT_VERIFIED_OPEN");
  const packageVacancy = input.applicationPackage.vacancy;
  const recheckedVacancy = evidence.vacancy;
  const identityFields = ["id", "title", "employer", "location", "sourceUrl", "applicationUrl"];
  if (!packageVacancy || identityFields.some(field => packageVacancy[field] !== recheckedVacancy[field])) {
    return fail("VACANCY_IDENTITY_MISMATCH");
  }
  const approval = input.approval;
  if (!approval || approval.status !== "APPROVED_FOR_SIMULATION_ONLY" ||
      approval.applicationId !== input.applicationId || approval.candidateId !== input.candidateId ||
      approval.candidatePhoneE164 !== input.candidatePhoneE164 || approval.approvalPhrase !== "approved" ||
      approval.liveMessageSent !== false || approval.liveSubmissionAllowed !== false ||
      canonicalTime(approval.approvedAt, "Approval time") > canonicalTime(input.asOf, "Evaluation time")) return fail("CANDIDATE_APPROVAL_MISSING_OR_MISMATCHED");
  const actual = await fingerprint(input.applicationId, input.candidateId, rendered, cryptoImpl);
  if (actual !== approval.packageFingerprint) return fail("PACKAGE_CHANGED_AFTER_APPROVAL");
  if (canonicalTime(input.asOf, "Evaluation time") >= canonicalTime(approval.expiresAt, "Approval expiry")) {
    return fail("APPROVAL_EXPIRED");
  }
  return freeze({
    status: "READY_FOR_SIMULATED_HANDOFF_ONLY",
    reason: "ALL_SYNTHETIC_GATES_PASSED",
    vacancyEvidenceStatus: evidence.status,
    readyForSimulatedHandoff: true,
    liveSubmissionAllowed: false,
    executionPerformed: false
  });
}

/** Create an immutable, in-memory lifecycle record for invented candidates. */
export function createApplicationLifecycle(input) {
  exactRecord(input, ["applicationId", "candidateId", "packageFingerprint", "createdAt"], "Lifecycle input");
  const applicationId = boundedText(input.applicationId, 100, "Application ID");
  const candidateId = boundedText(input.candidateId, 100, "Candidate ID");
  const packageFingerprint = boundedText(input.packageFingerprint, 128, "Package fingerprint");
  canonicalTime(input.createdAt, "Creation time");
  return freeze({
    version: 1, applicationId, candidateId, packageFingerprint,
    status: "PREPARED", pausedFrom: null, approvalStatus: "NOT_REQUESTED",
    queueStatus: "NOT_QUEUED", outcomes: [], events: [], submission: "NOT_SUBMITTED"
  });
}

/**
 * Apply one candidate-owned lifecycle action. Duplicate action IDs are
 * idempotent. Withdrawal invalidates approval and queued work, including
 * withdrawal after simulated approval. This pure reducer never sends.
 */
export function transitionApplicationLifecycle(current, action) {
  exactRecord(current, ["version", "applicationId", "candidateId", "packageFingerprint", "status",
    "pausedFrom", "approvalStatus", "queueStatus", "outcomes", "events", "submission"], "Lifecycle record");
  exactRecord(action, ["actionId", "action", "actorCandidateId", "occurredAt", "outcome", "evidenceClass", "approval"], "Lifecycle action");
  const actionId = boundedText(action.actionId, 100, "Action ID");
  const at = action.occurredAt;
  canonicalTime(at, "Action time");
  if (action.actorCandidateId !== current.candidateId) throw new Error("Candidate ownership mismatch");
  if (!ACTIONS.includes(action.action)) throw new TypeError("Lifecycle action is invalid");
  const prior = current.events.find(e => e.actionId === actionId);
  if (prior) {
    if (prior.action !== action.action || prior.occurredAt !== action.occurredAt ||
        prior.outcome !== action.outcome || prior.evidenceClass !== action.evidenceClass) {
      throw new Error("Action ID was already used for a different action");
    }
    return current;
  }
  if (action.action !== "RECORD_OUTCOME" && (action.outcome !== null || action.evidenceClass !== null)) {
    throw new TypeError("Outcome fields are only valid for outcome actions");
  }
  if (action.action !== "APPROVE" && action.approval !== null) throw new TypeError("Approval evidence is only valid for approval actions");
  let status = current.status, pausedFrom = current.pausedFrom;
  let approvalStatus = current.approvalStatus, queueStatus = current.queueStatus;
  let outcomes = current.outcomes;
  switch (action.action) {
    case "REQUEST_APPROVAL":
      if (status !== "PREPARED") throw new Error("Approval can only be requested for a prepared application");
      status = "AWAITING_APPROVAL"; approvalStatus = "PENDING"; break;
    case "APPROVE":
      if (status !== "AWAITING_APPROVAL" || approvalStatus !== "PENDING") throw new Error("Application is not awaiting approval");
      exactRecord(action.approval, ["status", "requestId", "applicationId", "candidateId", "candidatePhoneE164", "packageFingerprint", "approvedAt", "expiresAt", "approvalPhrase", "liveMessageSent", "liveSubmissionAllowed"], "Approval evidence");
      if (action.approval.status !== "APPROVED_FOR_SIMULATION_ONLY" ||
          action.approval.applicationId !== current.applicationId || action.approval.candidateId !== current.candidateId ||
          action.approval.packageFingerprint !== current.packageFingerprint || action.approval.candidatePhoneE164 !== phone(action.approval.candidatePhoneE164, "Approval candidate phone") ||
          action.approval.approvalPhrase !== "approved" || action.approval.liveMessageSent !== false || action.approval.liveSubmissionAllowed !== false ||
          canonicalTime(action.occurredAt, "Approval action time") < canonicalTime(action.approval.approvedAt, "Approval time") ||
          canonicalTime(action.occurredAt, "Approval action time") >= canonicalTime(action.approval.expiresAt, "Approval expiry")) {
        throw new Error("Candidate approval evidence does not match this application or is expired");
      }
      status = "APPROVED_FOR_SIMULATION_ONLY"; approvalStatus = "APPROVED_FOR_SIMULATION_ONLY"; break;
    case "PAUSE":
      if (!["PREPARED", "AWAITING_APPROVAL", "APPROVED_FOR_SIMULATION_ONLY", "QUEUED"].includes(status)) throw new Error("Application cannot be paused");
      pausedFrom = status; status = "PAUSED"; break;
    case "RESUME":
      if (status !== "PAUSED" || !pausedFrom) throw new Error("Application is not paused");
      status = pausedFrom; pausedFrom = null; break;
    case "QUEUE":
      if (status !== "APPROVED_FOR_SIMULATION_ONLY") throw new Error("Only an approved application can be queued");
      status = "QUEUED"; queueStatus = "QUEUED_FOR_SIMULATION_ONLY"; break;
    case "CANCEL_QUEUED":
      if (status !== "QUEUED") throw new Error("No queued application can be cancelled");
      status = "CANCELLED"; queueStatus = "CANCELLED"; approvalStatus = "INVALIDATED"; break;
    case "WITHDRAW":
      if (status === "WITHDRAWN" || status === "CANCELLED") throw new Error("Application is already inactive");
      status = "WITHDRAWN"; pausedFrom = null; approvalStatus = "INVALIDATED";
      queueStatus = queueStatus === "QUEUED_FOR_SIMULATION_ONLY" ? "CANCELLED" : queueStatus; break;
    case "RECORD_OUTCOME":
      if (!OUTCOMES.includes(action.outcome) || !EVIDENCE.includes(action.evidenceClass)) throw new TypeError("Outcome or evidence class is invalid");
      if (status === "WITHDRAWN" || status === "CANCELLED") throw new Error("Inactive applications cannot receive outcomes");
      outcomes = [...outcomes, freeze({ outcome: action.outcome, evidenceClass: action.evidenceClass, occurredAt: at })]; break;
  }
  const event = freeze({ actionId, action: action.action, occurredAt: at,
    actorCategory: "CANDIDATE", outcome: action.outcome, evidenceClass: action.evidenceClass });
  return freeze({ ...current, status, pausedFrom, approvalStatus, queueStatus,
    outcomes, events: [...current.events, event], submission: "NOT_SUBMITTED" });
}

export const APPLICATION_LIFECYCLE_OUTCOMES = OUTCOMES;
export const APPLICATION_LIFECYCLE_EVIDENCE = EVIDENCE;
