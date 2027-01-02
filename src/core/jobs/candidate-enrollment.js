import { isAuthenticatedChannelIdentityContext } from "../channel/ingress-orchestrator.js";
import { isVerifiedPersistedJobsEventProof } from "./persisted-event-authority.js";
import { consumeJobsCandidateConsentEvidence, isJobsCandidateConsentEvidence, isUnconsumedJobsCandidateConsentEvidence } from "./candidate-consent.js";

function id(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value;
}
function timestamp(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new TypeError(label + " must be canonical UTC");
  }
  return value;
}

/**
 * Candidate enrolment requires both a trusted shared-ingress identity and
 * one-time Core-issued evidence that the exact Core-owned consent notice was
 * presented and accepted. It never accepts an AI proposal or a raw boolean.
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
    async enroll({ identityContext, consentEvidence }) {
      if (!isAuthenticatedChannelIdentityContext(identityContext) && !isVerifiedPersistedJobsEventProof(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      if (!isJobsCandidateConsentEvidence(consentEvidence)) {
        throw new TypeError("Core-issued candidate consent evidence is required");
      }
      if (consentEvidence.ownerUserId !== identityContext.ownerUserId ||
          consentEvidence.purpose !== "CV_AND_JOB_SEARCH") {
        throw new Error("Candidate consent does not match this authenticated identity and purpose");
      }
      const ownerUserId = identityContext.ownerUserId;
      const existing = await repository.getByOwner(ownerUserId);
      if (existing) {
        if (existing.consentRequestId === consentEvidence.requestId) {
          consumeJobsCandidateConsentEvidence(consentEvidence);
          return Object.freeze({
            status: existing.consentStatus === "ACTIVE" && existing.candidateStatus === "ACTIVE"
              ? "ALREADY_ENROLLED" : "RECOVERY_REQUIRED",
            candidateId: existing.candidateId
          });
        }
        consumeJobsCandidateConsentEvidence(consentEvidence);
        return Object.freeze({ status: "RECOVERY_REQUIRED", candidateId: existing.candidateId });
      }
      if (!isUnconsumedJobsCandidateConsentEvidence(consentEvidence)) {
        throw new Error("Unused Core-issued candidate consent evidence is required");
      }

      const createdAt = timestamp(clock.now(), "Candidate enrolment time");
      const acceptedAt = timestamp(consentEvidence.acceptedAt, "Consent acceptance time");
      if (Date.parse(acceptedAt) > Date.parse(createdAt)) throw new Error("Consent cannot be accepted after candidate enrolment");
      const candidateId = id(idGenerator.next(), "Candidate ID");
      const consentId = id(idGenerator.next(), "Consent ID");
      const result = await repository.createWithConsent({
        candidateId, consentId, consentRequestId: consentEvidence.requestId, ownerUserId,
        createdAt,
        purpose: consentEvidence.purpose,
        noticeVersion: consentEvidence.noticeVersion,
        acceptedAt: consentEvidence.acceptedAt
      });
      const saved = await repository.getByOwner(ownerUserId);
      if (!saved) throw new Error("Candidate enrolment did not persist");
      if (saved.consentRequestId !== consentEvidence.requestId) {
        throw new Error("Candidate enrolment resolved to a different consent request");
      }
      // Consume only after durable persistence is confirmed. If the write fails,
      // the candidate can retry with the same still-valid evidence. A concurrent
      // duplicate that observes the same persisted request is an idempotent replay.
      consumeJobsCandidateConsentEvidence(consentEvidence);
      return Object.freeze({
        status: result?.created === true ? "ENROLLED" : "ALREADY_ENROLLED",
        candidateId: saved.candidateId,
        consentStatus: saved.consentStatus,
        candidateStatus: saved.candidateStatus
      });
    },

    async getForCurrentCandidate(identityContext) {
      if (!isAuthenticatedChannelIdentityContext(identityContext) && !isVerifiedPersistedJobsEventProof(identityContext)) {
        throw new TypeError("A trusted Core Jobs identity proof is required");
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
