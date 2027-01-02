import { getAuthenticatedChannelMessageText, isAuthenticatedChannelIdentityContext } from "../channel/ingress-orchestrator.js";
import { getVerifiedPersistedJobsEventMessageText, isVerifiedPersistedJobsEventProof } from "./persisted-event-authority.js";

function isTrustedJobsContext(value) { return isAuthenticatedChannelIdentityContext(value) || isVerifiedPersistedJobsEventProof(value); }
function getTrustedJobsMessageText(value) { return isVerifiedPersistedJobsEventProof(value) ? getVerifiedPersistedJobsEventMessageText(value) : getAuthenticatedChannelMessageText(value); }

const PURPOSE = "CV_AND_JOB_SEARCH";
const REQUESTS = new WeakSet();
// Across flow instances, only one pending consent request may exist per Core owner.
const PENDING_REQUEST_BY_OWNER = new Map();
const ACCEPTED_EVIDENCE = new WeakSet();
const CONSUMED_EVIDENCE = new WeakSet();
// A trusted inbound event can authorize at most one pending consent request.
// WeakSet identity is safe here because ingress issues one opaque context per persisted event.
const CONSUMED_REPLY_CONTEXTS = new WeakSet();
const ATTEMPTED_REPLY_CONTEXTS = new WeakSet();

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
  return Date.parse(value);
}
function asciiCaseFold(value) {
  return value.replace(/[a-z]/gu, character => character.toUpperCase());
}
function exactReply(value, phrase) {
  return typeof value === "string" && asciiCaseFold(value) === asciiCaseFold(phrase);
}

/**
 * Creates an explicit, purpose-bound consent exchange.
 * The notice text/version and exact reply phrase must come from a Core-owned,
 * separately approved catalogue. This module does not author legal notice text.
 */
export function createJobsCandidateConsentFlow({
  noticeText, noticeVersion, replyPhrase = "I AGREE TO CV AND JOB SEARCH",
  maximumValidityMs = 15 * 60 * 1000,
  clock
}) {
  if (typeof noticeText !== "string" || !noticeText.trim() || noticeText.length > 4000 ||
      typeof noticeVersion !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(noticeVersion) ||
      typeof replyPhrase !== "string" || !/^[A-Z0-9 ]{8,100}$/u.test(replyPhrase) ||
      !Number.isSafeInteger(maximumValidityMs) || maximumValidityMs < 60_000 ||
      maximumValidityMs > 60 * 60 * 1000 || typeof clock?.now !== "function") {
    throw new TypeError("Approved Jobs consent catalogue configuration is required");
  }

  function removeExpiredRequests(nowValue) {
    const now = timestamp(nowValue, "Consent cleanup time");
    for (const [ownerUserId, pending] of PENDING_REQUEST_BY_OWNER) {
      if (now >= timestamp(pending.expiresAt, "Consent expiry")) PENDING_REQUEST_BY_OWNER.delete(ownerUserId);
    }
  }

  return Object.freeze({
    createRequest({ identityContext, requestId }) {
      if (!isAuthenticatedChannelIdentityContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      const createdAt = clock.now();
      const created = timestamp(createdAt, "Consent request time");
      const expiresAt = new Date(created + maximumValidityMs).toISOString();
      const expires = timestamp(expiresAt, "Consent expiry");
      removeExpiredRequests(createdAt);
      const request = Object.freeze({
        version: 1,
        requestId: id(requestId, "Consent request ID"),
        ownerUserId: identityContext.ownerUserId,
        requestInboundEventId: identityContext.inboundEventId,
        purpose: PURPOSE,
        noticeVersion,
        noticeText,
        requiredReply: replyPhrase,
        createdAt,
        expiresAt
      });
      // Only the newest consent request for a candidate remains eligible.
      // Replacing this entry immediately supersedes any earlier request.
      // Keep the old object recognisable as Core-issued so accept() can
      // distinguish a superseded request from a forged request; the owner map
      // below is the authority for whether it is still current.
      REQUESTS.add(request);
      PENDING_REQUEST_BY_OWNER.set(identityContext.ownerUserId, request);
      return request;
    },

    accept({ identityContext, request, displayedText }) {
      if (!isAuthenticatedChannelIdentityContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      if (CONSUMED_REPLY_CONTEXTS.has(identityContext) || ATTEMPTED_REPLY_CONTEXTS.has(identityContext)) {
        throw new Error("Authenticated reply event has already been used for a consent request");
      }
      if (!request || typeof request !== "object" || !REQUESTS.has(request)) {
        throw new TypeError("A Core-issued pending consent request is required");
      }
      if (request.ownerUserId !== identityContext.ownerUserId) {
        throw new Error("Consent request belongs to another Core identity");
      }
      if (PENDING_REQUEST_BY_OWNER.get(request.ownerUserId) !== request) {
        throw new TypeError("A current, non-superseded Core-issued consent request is required");
      }
      if (request.requestInboundEventId === identityContext.inboundEventId) throw new Error("Consent reply must be a distinct authenticated inbound event");
      if (displayedText !== request.noticeText) throw new Error("Exact consent notice must be presented");
      if (!exactReply(getAuthenticatedChannelMessageText(identityContext), request.requiredReply)) throw new Error("Exact consent phrase is required from the authenticated inbound event");
      const created = timestamp(request.createdAt, "Consent request time");
      const expires = timestamp(request.expiresAt, "Consent expiry");
      const receivedAt = identityContext.receivedAt;
      const received = timestamp(receivedAt, "Consent reply time");
      const now = timestamp(clock.now(), "Consent evaluation time");
      removeExpiredRequests(new Date(now).toISOString());
      if (received < created || received >= expires || now >= expires || received > now) {
        throw new Error("Consent request is expired or reply time is invalid");
      }
      // Consume the event only after every request-specific check succeeds.
      // This prevents one inbound reply from being replayed against overlapping requests.
      CONSUMED_REPLY_CONTEXTS.add(identityContext);
      REQUESTS.delete(request);
      PENDING_REQUEST_BY_OWNER.delete(request.ownerUserId);
      const evidence = Object.freeze({
        version: 1,
        requestId: request.requestId,
        ownerUserId: request.ownerUserId,
        purpose: request.purpose,
        noticeVersion: request.noticeVersion,
        acceptedAt: receivedAt,
        inboundEventId: identityContext.inboundEventId
      });
      ACCEPTED_EVIDENCE.add(evidence);
      return evidence;
    }
  });
}

export function consumeJobsCandidateConsentEvidence(value) {
  if (!value || typeof value !== "object" || !ACCEPTED_EVIDENCE.has(value) || CONSUMED_EVIDENCE.has(value)) return false;
  CONSUMED_EVIDENCE.add(value);
  return true;
}

export function isJobsCandidateConsentEvidence(value) {
  return Boolean(value && typeof value === "object" && (ACCEPTED_EVIDENCE.has(value) || CONSUMED_EVIDENCE.has(value)));
}

export function isUnconsumedJobsCandidateConsentEvidence(value) {
  return Boolean(value && typeof value === "object" && ACCEPTED_EVIDENCE.has(value) && !CONSUMED_EVIDENCE.has(value));
}


/**
 * Durable D1-backed consent flow for runtime integration. Unlike the legacy
 * in-memory flow above, request state and one-time reply consumption survive
 * Worker restarts and concurrent isolates.
 */
export function createDurableJobsCandidateConsentFlow({
  repository, noticeText, noticeVersion, replyPhrase = "I AGREE TO CV AND JOB SEARCH",
  maximumValidityMs = 15 * 60 * 1000, clock, cryptoImpl = globalThis.crypto, verifyNoticeSent
}) {
  if (typeof repository?.createPending !== "function" ||
      typeof repository?.getPendingByOwner !== "function" ||
      typeof repository?.acceptPending !== "function" ||
      typeof repository?.recordFailedAttempt !== "function" ||
      typeof repository?.getAcceptedByReplyEvent !== "function") {
    throw new TypeError("Durable Jobs consent repository is incomplete");
  }
  if (typeof noticeText !== "string" || !noticeText.trim() || noticeText.length > 4000 ||
      typeof noticeVersion !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(noticeVersion) ||
      typeof replyPhrase !== "string" || !/^[A-Z0-9 ]{8,100}$/u.test(replyPhrase) ||
      !Number.isSafeInteger(maximumValidityMs) || maximumValidityMs < 60_000 ||
      maximumValidityMs > 60 * 60 * 1000 || typeof clock?.now !== "function" ||
      typeof cryptoImpl?.subtle?.digest !== "function" || typeof verifyNoticeSent !== "function") {
    throw new TypeError("Approved Jobs consent catalogue, clock and WebCrypto are required");
  }
  const noticeBytes = new TextEncoder().encode(noticeText);
  const digestHex = async () => Array.from(new Uint8Array(await cryptoImpl.subtle.digest("SHA-256", noticeBytes)))
    .map(byte => byte.toString(16).padStart(2, "0")).join("");

  return Object.freeze({
    async createRequest({ identityContext, requestId }) {
      if (!isTrustedJobsContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      const createdAt = clock.now();
      timestamp(createdAt, "Consent request time");
      const expiresAt = new Date(Date.parse(createdAt) + maximumValidityMs).toISOString();
      const noticeSha256 = await digestHex();
      const request = Object.freeze({
        version: 1,
        requestId: id(requestId, "Consent request ID"),
        ownerUserId: identityContext.ownerUserId,
        requestInboundEventId: identityContext.inboundEventId,
        purpose: PURPOSE,
        noticeVersion,
        noticeText,
        noticeSha256,
        requiredReply: replyPhrase,
        createdAt,
        expiresAt
      });
      await repository.createPending({
        requestId: request.requestId,
        ownerUserId: request.ownerUserId,
        purpose: request.purpose,
        noticeVersion: request.noticeVersion,
        noticeSha256,
        requestInboundEventId: request.requestInboundEventId,
        createdAt,
        expiresAt
      });
      REQUESTS.add(request);
      return request;
    },

    async getCurrentRequest({ identityContext }) {
      if (!isTrustedJobsContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      const row = await repository.getPendingByOwner(identityContext.ownerUserId, PURPOSE);
      if (!row) return null;
      const now = clock.now();
      timestamp(now, "Consent request lookup time");
      if (row.failed_attempts >= 3 || Date.parse(row.expires_at) <= Date.parse(now)) return null;
      const expectedHash = await digestHex();
      if (row.notice_version !== noticeVersion || row.notice_sha256 !== expectedHash) {
        throw new Error("Pending consent notice no longer matches the approved catalogue");
      }
      const request = Object.freeze({
        version: 1,
        requestId: row.request_id,
        ownerUserId: row.owner_user_id,
        requestInboundEventId: row.request_inbound_event_id,
        purpose: row.purpose,
        noticeVersion: row.notice_version,
        noticeText,
        noticeSha256: row.notice_sha256,
        requiredReply: replyPhrase,
        createdAt: row.created_at,
        expiresAt: row.expires_at
      });
      REQUESTS.add(request);
      return request;
    },

    async recoverAccepted({ identityContext }) {
      if (!isTrustedJobsContext(identityContext)) {
        throw new TypeError("A trusted Core Jobs identity proof is required");
      }
      const row = await repository.getAcceptedByReplyEvent({
        replyInboundEventId: identityContext.inboundEventId,
        ownerUserId: identityContext.ownerUserId
      });
      if (!row || row.owner_user_id !== identityContext.ownerUserId ||
          row.reply_inbound_event_id !== identityContext.inboundEventId ||
          row.status !== "ACCEPTED" || row.purpose !== PURPOSE ||
          typeof row.request_id !== "string" || typeof row.notice_version !== "string" ||
          typeof row.accepted_at !== "string" || row.accepted_at !== identityContext.receivedAt) return null;
      const evidence = Object.freeze({
        version: 1, requestId: row.request_id, ownerUserId: row.owner_user_id,
        purpose: row.purpose, noticeVersion: row.notice_version,
        acceptedAt: row.accepted_at, inboundEventId: row.reply_inbound_event_id
      });
      ACCEPTED_EVIDENCE.add(evidence);
      return evidence;
    },

    async accept({ identityContext, request, displayedText }) {
      if (!isTrustedJobsContext(identityContext)) {
        throw new TypeError("A trusted ingress identity context is required");
      }
      if (CONSUMED_REPLY_CONTEXTS.has(identityContext) || ATTEMPTED_REPLY_CONTEXTS.has(identityContext)) {
        throw new Error("Authenticated reply event has already been used for a consent request");
      }
      if (!request || typeof request !== "object" || !REQUESTS.has(request)) {
        throw new TypeError("A Core-issued pending consent request is required");
      }
      if (request.ownerUserId !== identityContext.ownerUserId) {
        throw new Error("Consent request belongs to another Core identity");
      }
      if (request.requestInboundEventId === identityContext.inboundEventId) {
        throw new Error("Consent reply must be a distinct authenticated inbound event");
      }
      if (await verifyNoticeSent({ request, identityContext }) !== true) {
        throw new Error("The exact consent notice has not been accepted by the existing outbox for sending");
      }
      if (displayedText !== request.noticeText || request.noticeVersion !== noticeVersion ||
          request.noticeSha256 !== await digestHex()) {
        throw new Error("Exact approved consent notice must be presented");
      }
      if (!exactReply(getTrustedJobsMessageText(identityContext), request.requiredReply)) {
        await repository.recordFailedAttempt({
          requestId: request.requestId, ownerUserId: request.ownerUserId,
          inboundEventId: identityContext.inboundEventId, attemptedAt: identityContext.receivedAt
        });
        ATTEMPTED_REPLY_CONTEXTS.add(identityContext);
        throw new Error("Exact consent phrase is required from the authenticated inbound event");
      }
      const receivedAt = identityContext.receivedAt;
      timestamp(receivedAt, "Consent reply time");
      const now = clock.now();
      timestamp(now, "Consent evaluation time");
      if (Date.parse(receivedAt) < Date.parse(request.createdAt) ||
          Date.parse(receivedAt) >= Date.parse(request.expiresAt) ||
          Date.parse(now) >= Date.parse(request.expiresAt) ||
          Date.parse(receivedAt) > Date.parse(now)) {
        throw new Error("Consent request is expired or reply time is invalid");
      }
      const accepted = await repository.acceptPending({
        requestId: request.requestId,
        ownerUserId: request.ownerUserId,
        requestInboundEventId: request.requestInboundEventId,
        replyInboundEventId: identityContext.inboundEventId,
        acceptedAt: receivedAt,
        consumedAt: now
      });
      if (!accepted) throw new Error("Consent request is no longer pending, has expired, or was already consumed");
      CONSUMED_REPLY_CONTEXTS.add(identityContext);
      REQUESTS.delete(request);
      PENDING_REQUEST_BY_OWNER.delete(request.ownerUserId);
      const evidence = Object.freeze({
        version: 1,
        requestId: request.requestId,
        ownerUserId: request.ownerUserId,
        purpose: request.purpose,
        noticeVersion: request.noticeVersion,
        acceptedAt: receivedAt,
        inboundEventId: identityContext.inboundEventId
      });
      ACCEPTED_EVIDENCE.add(evidence);
      return evidence;
    }
  });
}
