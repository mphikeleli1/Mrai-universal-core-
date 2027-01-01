import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createJobsCandidateEnrollmentService } from "../src/core/jobs/candidate-enrollment.js";
import { createD1JobsCandidateRepository } from "../src/infrastructure/d1/jobs-candidate-repository.js";

const NOW = "2027-01-01T10:00:00.000Z";
const CONSENT = Object.freeze({
  accepted: true,
  purpose: "CV_AND_JOB_SEARCH",
  noticeVersion: "jobs-candidate-consent-v1"
});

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
async function identity(ownerUserId, providerMessageId = "provider-1") {
  let sequence = 0;
  const ingress = createChannelIngress({
    channelPort: { parseInbound: () => ({
      kind: "message", contentType: "text", content: { text: "I agree to CV and job-search processing" },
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
    idGenerator: { next: () => "event-" + (++sequence) },
    lookupKeyIds: ["hmac-key"],
    activeSealKeyId: "seal-key"
  });
  const result = await ingress.receive({});
  assert.equal(result.status, "received");
  return result.identityContext;
}

test("enrols only an authenticated ingress owner after explicit purpose-specific consent", async () => {
  const { db, service } = setup();
  const identityContext = await identity("user-a");
  const result = await service.enroll({ identityContext, consent: CONSENT });
  assert.equal(result.status, "ENROLLED");
  assert.equal(result.consentStatus, "ACTIVE");
  const saved = await service.getForCurrentCandidate(identityContext);
  assert.equal(saved.ownerUserId, "user-a");
  assert.equal(saved.candidateId, result.candidateId);
  assert.equal(saved.purpose, "CV_AND_JOB_SEARCH");
  assert.equal(saved.noticeVersion, "jobs-candidate-consent-v1");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates").get().n, 1);
  db.close();
});

test("rejects forged identity, absent consent, wrong purpose and obsolete notice", async () => {
  const { db, service } = setup();
  await assert.rejects(() => service.enroll({
    identityContext: { ownerUserId: "user-a" }, consent: CONSENT
  }), /trusted ingress identity context is required/u);
  const identityContext = await identity("user-a");
  for (const consent of [
    { ...CONSENT, accepted: false },
    { ...CONSENT, purpose: "GENERAL_CHAT" },
    { ...CONSENT, noticeVersion: "old-version" },
    { ...CONSENT, extra: "untrusted" }
  ]) {
    await assert.rejects(() => service.enroll({ identityContext, consent }));
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates").get().n, 0);
  db.close();
});

test("enrolment is idempotent and a concurrent duplicate cannot create a second profile", async () => {
  const { db, service } = setup();
  const identityContext = await identity("user-a");
  const results = await Promise.all([
    service.enroll({ identityContext, consent: CONSENT }),
    service.enroll({ identityContext, consent: CONSENT })
  ]);
  assert.equal(results.filter(x => x.status === "ENROLLED").length, 1);
  assert.equal(results.filter(x => x.status === "ALREADY_ENROLLED").length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs_candidates WHERE owner_user_id='user-a'").get().n, 1);
  db.close();
});

test("candidate ownership is isolated and consent revocation pauses access", async () => {
  const { db, service } = setup();
  const a = await identity("user-a");
  const b = await identity("user-b", "provider-2");
  const enrolled = await service.enroll({ identityContext: a, consent: CONSENT });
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
  assert.equal((await service.enroll({ identityContext: a, consent: CONSENT })).status, "RECOVERY_REQUIRED");
  db.close();
});

test("candidate repository rejects invalid IDs, purposes and timestamps", async () => {
  const { db, repository } = setup();
  await assert.rejects(() => repository.getByOwner(""), /Owner ID is invalid/u);
  await assert.rejects(() => repository.createWithConsent({
    candidateId: "candidate-1", consentId: "consent-1", ownerUserId: "owner-1",
    purpose: "OTHER", noticeVersion: "jobs-candidate-consent-v1",
    acceptedAt: NOW
  }), /purpose or notice version is invalid/u);
  await assert.rejects(() => repository.createWithConsent({
    candidateId: "candidate-1", consentId: "consent-1", ownerUserId: "owner-1",
    purpose: "CV_AND_JOB_SEARCH", noticeVersion: "jobs-candidate-consent-v1",
    acceptedAt: "yesterday"
  }), /canonical UTC/u);
  db.close();
});
