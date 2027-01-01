import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createJobsCandidateConsentFlow } from "../src/core/jobs/candidate-consent.js";
import { createJobsCandidateEnrollmentService } from "../src/core/jobs/candidate-enrollment.js";
import { createD1JobsCandidateRepository } from "../src/infrastructure/d1/jobs-candidate-repository.js";

const NOW = "2027-01-01T10:00:00.000Z";
const NOTICE = "Synthetic test notice: your CV information is used only for your job-search request. You can revoke consent.";

function createD1(db) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() { return db.prepare(sql).get(...args) ?? null; },
            async all() { return { results: db.prepare(sql).all(...args) }; },
            async run() {
              const result = db.prepare(sql).run(...args);
              return { meta: { changes: Number(result.changes) } };
            }
          };
        }
      };
    }
  };
}
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE jobs_candidates (
      candidate_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN ('ACTIVE','PAUSED','CLOSED')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(version >= 1),
      consent_id TEXT NOT NULL UNIQUE,
      consent_request_id TEXT NOT NULL UNIQUE,
      consent_purpose TEXT NOT NULL CHECK(consent_purpose='CV_AND_JOB_SEARCH'),
      consent_notice_version TEXT NOT NULL,
      consent_status TEXT NOT NULL CHECK(consent_status IN ('ACTIVE','REVOKED')),
      consent_accepted_at TEXT NOT NULL,
      consent_revoked_at TEXT,
      CHECK((consent_status='ACTIVE' AND consent_revoked_at IS NULL) OR
            (consent_status='REVOKED' AND consent_revoked_at IS NOT NULL))
    );
  `);
  const repository = createD1JobsCandidateRepository(createD1(db));
  let sequence = 0;
  const service = createJobsCandidateEnrollmentService({
    repository,
    idGenerator: { next: () => "generated-" + (++sequence) },
    clock: { now: () => NOW }
  });
  return { db, repository, service };
}
async function identity(ownerUserId, providerMessageId = "provider-1", messageText = "I AGREE TO CV AND JOB SEARCH") {
  let sequence = 0;
  const ingress = createChannelIngress({
    channelPort: { parseInbound: () => ({
      kind: "message", contentType: "text", content: { text: messageText },
      senderChatId: "27820001111@c.us", providerMessageId, providerTimestamp: 1798797600
    }) },
    hmac: { digest: async () => "digest" },
    routeRepository: { findActiveByLookupHashes: async () => ({ ownerUserId, status: "active" }) },
    conversationRepository: { findOrCreateActive: async () => ({ conversationId: "conversation-" + ownerUserId }) },
    payloadSealer: { seal: async input => ({
      payloadId: input.payloadId, ownerUserId: input.ownerUserId, purpose: input.purpose,
      keyId: input.keyId, algorithm: "AES-256-GCM", nonceB64: "nonce",
      ciphertextB64: "ciphertext", authTagB64: "tag"
    }) },
    inboundRepository: {
      countRecentMessages: async () => 0,
      insertMessage: async () => ({ inserted: true }),
      insertStatus: async () => ({ inserted: true })
    },
    clock: { now: () => NOW },
    idGenerator: { next: () => "event-" + providerMessageId + "-" + (++sequence) },
    lookupKeyIds: ["hmac-key"],
    activeSealKeyId: "seal-key"
  });
  const result = await ingress.receive({});
  assert.equal(result.status, "received");
  return result.identityContext;
}
async function consentEvidence(identityContext, requestId = "consent-request-1") {
  const flow = createJobsCandidateConsentFlow({
    noticeText: NOTICE,
    noticeVersion: "jobs-candidate-consent-v1"
  });
  const request = flow.createRequest({
    identityContext, requestId, createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const replyIdentity = await identity(identityContext.ownerUserId, "consent-reply-" + requestId);
  return flow.accept({ identityContext: replyIdentity, request, displayedText: NOTICE, asOf: NOW });
}

test("enrols only an authenticated ingress owner after exact Core-owned consent acceptance", async () => {
  const { db, service } = setup();
  const identityContext = await identity("user-a");
  const result = await service.enroll({
    identityContext, consentEvidence: await consentEvidence(identityContext)
  });
  assert.equal(result.status, "ENROLLED");
  assert.equal(result.consentStatus, "ACTIVE");
  const saved = await service.getForCurrentCandidate(identityContext);
  assert.equal(saved.ownerUserId, "user-a");
  assert.equal(saved.candidateId, result.candidateId);
  assert.equal(saved.purpose, "CV_AND_JOB_SEARCH");
  assert.equal(saved.noticeVersion, "jobs-candidate-consent-v1");
  assert.equal(saved.consentRequestId, "consent-request-1");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates").get().n, 1);
  db.close();
});

test("rejects forged identity and caller-created consent evidence", async () => {
  const { db, service } = setup();
  await assert.rejects(() => service.enroll({
    identityContext: { ownerUserId: "user-a" }, consentEvidence: {}
  }), /trusted ingress identity context is required/u);
  const identityContext = await identity("user-a");
  await assert.rejects(() => service.enroll({
    identityContext,
    consentEvidence: {
      version: 1, requestId: "request-1", ownerUserId: "user-a",
      purpose: "CV_AND_JOB_SEARCH", noticeVersion: "jobs-candidate-consent-v1",
      acceptedAt: NOW
    }
  }), /Core-issued candidate consent evidence is required/u);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates").get().n, 0);
  db.close();
});

test("trusted identity context does not expose or serialise inbound message text", async () => {
  const context = await identity("user-a", "provider-private-message", "private candidate message");
  assert.equal(Object.hasOwn(context, "messageText"), false);
  assert.equal(JSON.stringify(context).includes("private candidate message"), false);
});

test("consent requires the exact displayed notice, exact phrase, same identity and live expiry", async () => {
  const identityContext = await identity("user-a");
  const flow = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const request = flow.createRequest({
    identityContext, requestId: "request-1", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const noticeReplyIdentity = await identity("user-a", "provider-reply-notice");
  assert.throws(() => flow.accept({
    identityContext: noticeReplyIdentity, request, displayedText: "different notice", asOf: NOW
  }), /Exact consent notice/u);
  const wrongReplyIdentity = await identity("user-a", "provider-wrong-reply", "YES");
  const flow2 = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const request2 = flow2.createRequest({
    identityContext, requestId: "request-2", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  assert.throws(() => flow2.accept({
    identityContext: wrongReplyIdentity, request: request2, displayedText: NOTICE, asOf: NOW
  }), /Exact consent phrase/u);
  const otherIdentity = await identity("user-b", "provider-2");
  const flow3 = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const request3 = flow3.createRequest({
    identityContext, requestId: "request-3", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const otherReplyIdentity = await identity("user-b", "provider-reply-other");
  assert.throws(() => flow3.accept({
    identityContext: otherReplyIdentity, request: request3, displayedText: NOTICE, asOf: NOW
  }), /another Core identity/u);
  const flow4 = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const request4 = flow4.createRequest({
    identityContext, requestId: "request-4", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const expiryReplyIdentity = await identity("user-a", "provider-reply-expiry");
  assert.throws(() => flow4.accept({
    identityContext: expiryReplyIdentity, request: request4, displayedText: NOTICE, asOf: "2027-01-01T10:15:00.000Z"
  }), /expired/u);
});

test("consent phrase matching tolerates phone auto-capitalisation without accepting altered wording", async () => {
  const origin = await identity("user-a", "provider-lowercase-origin");
  const flow = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const request = flow.createRequest({
    identityContext: origin, requestId: "lowercase-reply-request", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const reply = await identity("user-a", "provider-lowercase-reply", "i agree to cv and job search");
  const accepted = flow.accept({ identityContext: reply, request, displayedText: NOTICE, asOf: NOW });
  assert.equal(accepted.requestId, "lowercase-reply-request");
  const altered = await identity("user-a", "provider-altered-reply", "I AGREE TO CV AND JOB SEARCH NOW");
  const secondFlow = createJobsCandidateConsentFlow({ noticeText: NOTICE, noticeVersion: "jobs-candidate-consent-v1" });
  const secondRequest = secondFlow.createRequest({
    identityContext: origin, requestId: "altered-reply-request", createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  assert.throws(() => secondFlow.accept({ identityContext: altered, request: secondRequest, displayedText: NOTICE, asOf: NOW }), /Exact consent phrase/u);
});

test("a new consent request supersedes the previous request for the same candidate", async () => {
  const originatingIdentity = await identity("user-a", "provider-request-origin");
  const flow = createJobsCandidateConsentFlow({
    noticeText: NOTICE,
    noticeVersion: "jobs-candidate-consent-v1"
  });
  const supersededRequest = flow.createRequest({
    identityContext: originatingIdentity,
    requestId: "superseded-request",
    createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const currentRequest = flow.createRequest({
    identityContext: originatingIdentity,
    requestId: "current-request",
    createdAt: NOW,
    expiresAt: "2027-01-01T10:15:00.000Z"
  });
  const oneReplyEvent = await identity("user-a", "provider-one-shared-reply");

  assert.throws(() => flow.accept({
    identityContext: oneReplyEvent,
    request: supersededRequest,
    displayedText: NOTICE,
    asOf: NOW
  }), /current, non-superseded/u);

  const accepted = flow.accept({
    identityContext: oneReplyEvent,
    request: currentRequest,
    displayedText: NOTICE,
    asOf: NOW
  });
  assert.equal(accepted.requestId, "current-request");
  assert.throws(() => flow.accept({
    identityContext: oneReplyEvent,
    request: currentRequest,
    displayedText: NOTICE,
    asOf: NOW
  }), /already been used for a consent request/u);
});

test("enrolment is idempotent and a concurrent duplicate cannot create a second profile", async () => {
  const { db, service } = setup();
  const identityContext = await identity("user-a");
  const evidence = await consentEvidence(identityContext);
  const results = await Promise.allSettled([
    service.enroll({ identityContext, consentEvidence: evidence }),
    service.enroll({ identityContext, consentEvidence: evidence })
  ]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 2);
  assert.equal(results.filter(x => x.status === "rejected").length, 0);
  assert.deepEqual(results.map(x => x.value.status).sort(), ["ALREADY_ENROLLED", "ENROLLED"]);
  assert.equal((await service.enroll({ identityContext, consentEvidence: evidence })).status, "ALREADY_ENROLLED");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id='user-a'").get().n, 1);
  db.close();
});

test("a failed candidate write does not consume consent evidence", async () => {
  const { db, repository } = setup();
  const identityContext = await identity("user-a", "provider-retry-write");
  const evidence = await consentEvidence(identityContext);
  let fail = true;
  const retryableRepository = {
    getByOwner: (...args) => repository.getByOwner(...args),
    revokeConsent: (...args) => repository.revokeConsent(...args),
    async createWithConsent(input) {
      if (fail) {
        fail = false;
        throw new Error("synthetic persistence failure");
      }
      return repository.createWithConsent(input);
    }
  };
  let sequence = 0;
  const retryableService = createJobsCandidateEnrollmentService({
    repository: retryableRepository,
    idGenerator: { next: () => "retry-generated-" + (++sequence) },
    clock: { now: () => NOW }
  });
  await assert.rejects(() => retryableService.enroll({ identityContext, consentEvidence: evidence }), /synthetic persistence failure/u);
  assert.equal((await retryableService.enroll({ identityContext, consentEvidence: evidence })).status, "ENROLLED");
  db.close();
});

test("candidate ownership is isolated and consent revocation pauses access", async () => {
  const { db, service } = setup();
  const a = await identity("user-a");
  const b = await identity("user-b", "provider-2");
  const enrolled = await service.enroll({
    identityContext: a, consentEvidence: await consentEvidence(a)
  });
  assert.equal(await service.getForCurrentCandidate(b), null);
  assert.deepEqual(await service.revokeCurrentCandidateConsent(b), {
    revoked: false, candidatePaused: false
  });
  assert.deepEqual(await service.revokeCurrentCandidateConsent(a), {
    revoked: true, candidatePaused: true
  });
  assert.equal(await service.getForCurrentCandidate(a), null);
  const row = db.prepare("SELECT status,consent_status,consent_revoked_at FROM jobs_candidates WHERE candidate_id=?")
    .get(enrolled.candidateId);
  assert.equal(row.status, "PAUSED");
  assert.equal(row.consent_status, "REVOKED");
  assert.equal(row.consent_revoked_at, NOW);
  assert.equal((await service.enroll({
    identityContext: a, consentEvidence: await consentEvidence(a, "consent-request-2")
  })).status, "RECOVERY_REQUIRED");
  db.close();
});

test("candidate repository rejects invalid IDs, purposes and timestamps", async () => {
  const { db, repository } = setup();
  await assert.rejects(() => repository.getByOwner(""), /Owner ID is invalid/u);
  assert.equal(await repository.getByOwner("core:owner/opaque-123"), null);
  await assert.rejects(() => repository.createWithConsent({
    candidateId: "candidate-1", consentId: "consent-1", consentRequestId: "request-1",
    ownerUserId: "owner-1", createdAt: NOW,
    purpose: "OTHER", noticeVersion: "jobs-candidate-consent-v1",
    acceptedAt: NOW
  }), /purpose or notice version is invalid/u);
  await assert.rejects(() => repository.createWithConsent({
    candidateId: "candidate-1", consentId: "consent-1", consentRequestId: "request-1",
    ownerUserId: "owner-1", createdAt: NOW,
    purpose: "CV_AND_JOB_SEARCH", noticeVersion: "jobs-candidate-consent-v1",
    acceptedAt: "yesterday"
  }), /canonical UTC/u);
  db.close();
});
