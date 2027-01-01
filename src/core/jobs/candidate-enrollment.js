import { isAuthenticatedChannelIdentityContext } from "../channel/identity-context.js";

const PURPOSE = "CV_AND_JOB_SEARCH";
const NOTICE_VERSION = "jobs-candidate-consent-v1";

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
function timestamp(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new TypeError(label + " must be canonical UTC");
  }
  return value;
}
function id(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value;
}

/**
 * Candidate enrolment is only available after the shared ingress has issued a
 * trusted identity context. Consent is explicit and purpose-specific.
 * Persistence is delegated to a Core-owned repository; this service never
 * accepts candidate/owner IDs from the AI or user message.
 */
export function createJobsCandidateEnrollmentService({ repository, idGenerator, clock }) {
  if (typeof repository?.getByOwner !== "function" ||
      typeof repository?.createWithConsent !== "function" ||
      typeof repository?.revokeConsent !== "function") {
    throw new TypeError("Jobs candidate repository is incomplete");
  }
  if (typeof idGenerator?.next !== "function" || typeof clock?.now !== "function") {
    throw new TypeError("Jobs candidate ID generator and clock are required");
  }

  return Object.freeze({
    async enroll({ identityContext, consent }) {
      if (!isAuthenticatedChannelIdentityContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      exactRecord(consent, ["accepted", "purpose", "noticeVersion"], "Candidate consent");
      if (consent.accepted !== true || consent.purpose !== PURPOSE ||
          consent.noticeVersion !== NOTICE_VERSION) {
        throw new Error("Explicit current CV and job-search consent is required");
      }
      const ownerUserId = identityContext.ownerUserId;
      const existing = await repository.getByOwner(ownerUserId);
      if (existing) return Object.freeze({
        status: existing.consentStatus === "ACTIVE" && existing.candidateStatus === "ACTIVE"
          ? "ALREADY_ENROLLED" : "RECOVERY_REQUIRED",
        candidateId: existing.candidateId
      });

      const createdAt = timestamp(clock.now(), "Candidate enrolment time");
      const candidateId = id(idGenerator.next(), "Candidate ID");
      const consentId = id(idGenerator.next(), "Consent ID");
      const result = await repository.createWithConsent({
        candidateId, consentId, ownerUserId, purpose: PURPOSE,
        noticeVersion: NOTICE_VERSION, acceptedAt: createdAt
      });
      const saved = await repository.getByOwner(ownerUserId);
      if (!saved) throw new Error("Candidate enrolment did not persist");
      return Object.freeze({
        status: result?.created === true ? "ENROLLED" : "ALREADY_ENROLLED",
        candidateId: saved.candidateId,
        consentStatus: saved.consentStatus,
        candidateStatus: saved.candidateStatus
      });
    },

    async getForCurrentCandidate(identityContext) {
      if (!isAuthenticatedChannelIdentityContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      const candidate = await repository.getByOwner(identityContext.ownerUserId);
      if (!candidate || candidate.candidateStatus !== "ACTIVE" || candidate.consentStatus !== "ACTIVE") return null;
      return candidate;
    },

    async revokeCurrentCandidateConsent(identityContext) {
      if (!isAuthenticatedChannelIdentityContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      const at = timestamp(clock.now(), "Consent revocation time");
      return repository.revokeConsent({ ownerUserId: identityContext.ownerUserId, revokedAt: at });
    }
  });
}
