import { isAuthenticatedChannelIdentityContext } from "../channel/ingress-orchestrator.js";
import { isVerifiedPersistedJobsEventProof } from "./persisted-event-authority.js";
import { evaluateJobsOwnerAccess } from "./owner-access.js";

const PURPOSES = Object.freeze({
  IN_PROGRESS_CV_ANSWERS: Object.freeze({ maximumBytes: 16_384, retentionDays: 30 }),
  CONFIRMED_PRIVATE_CV_DRAFT: Object.freeze({ maximumBytes: 49_152, retentionDays: 365 }),
  INTERVIEW_PRACTICE_ANSWERS: Object.freeze({ maximumBytes: 16_384, retentionDays: 90 })
});
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/u;
const KEY_ID = /^[a-z0-9][a-z0-9-]{2,31}$/u;
const SEALED_FIELDS = Object.freeze(["payloadId", "ownerUserId", "purpose", "keyId", "algorithm", "nonceB64", "ciphertextB64", "authTagB64", "wrappedDekNonceB64", "wrappedDekCiphertextB64", "wrappedDekAuthTagB64", "createdAt", "expiresAt", "erasedAt"]);
function cryptoRecord(record) { return Object.freeze(Object.fromEntries(SEALED_FIELDS.map(key => [key, record[key]]))); }

function exactObject(value, keys, label, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(label + " is invalid");
  }
  const own = Reflect.ownKeys(value);
  if (own.some(key => typeof key !== "string" || !keys.includes(key)) ||
      keys.some(key => !optional.includes(key) && !Object.hasOwn(value, key))) throw new TypeError(label + " has unexpected or missing fields");
  for (const key of keys) {
    if (optional.includes(key) && !Object.hasOwn(value, key)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) throw new TypeError(label + " contains an accessor");
  }
}
function utc(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new TypeError(label + " must be canonical UTC");
  return value;
}
function safeId(value, label) {
  if (typeof value !== "string" || !ID.test(value)) throw new TypeError(label + " is invalid");
  return value;
}
function expiry(createdAt, days) {
  return new Date(Date.parse(createdAt) + days * 86_400_000).toISOString();
}
function requireOwner(identityContext, record, operation) {
  const result = evaluateJobsOwnerAccess({
    identityContext,
    recordOwnerUserId: record.ownerUserId,
    recordStatus: record.candidateStatus,
    operation
  });
  if (!result.allowed) return false;
  return true;
}

/**
 * Core-owned lifecycle boundary for candidate protected payloads.
 * The repository must perform owner-scoped SQL for every operation. This
 * service is deliberately not registered in the live runtime.
 */
export function createJobsProtectedPayloadLifecycle({
  candidateRepository, payloadRepository, sealer, idGenerator, clock, activeKeyId
}) {
  if (typeof candidateRepository?.getByOwner !== "function" ||
      typeof payloadRepository?.insert !== "function" ||
      typeof payloadRepository?.getOwned !== "function" ||
      typeof payloadRepository?.replaceOwned !== "function") throw new TypeError("Jobs protected-payload repositories are incomplete");
  if (typeof sealer?.seal !== "function" || typeof sealer?.open !== "function" ||
      typeof sealer?.rewrap !== "function" || typeof sealer?.erase !== "function") throw new TypeError("Envelope payload sealer is incomplete");
  if (typeof idGenerator?.next !== "function" || typeof clock?.now !== "function" ||
      typeof activeKeyId !== "string" || !KEY_ID.test(activeKeyId)) throw new TypeError("Payload ID generator, clock and active key ID are required");

  async function activeCandidate(identityContext, allowInactive = false) {
    if (!isAuthenticatedChannelIdentityContext(identityContext) && !isVerifiedPersistedJobsEventProof(identityContext)) throw new TypeError("A trusted Core Jobs identity proof is required");
    const candidate = await candidateRepository.getByOwner(identityContext.ownerUserId);
    if (!candidate || candidate.ownerUserId !== identityContext.ownerUserId) return null;
    if (!allowInactive && (candidate.candidateStatus !== "ACTIVE" || candidate.consentStatus !== "ACTIVE")) return null;
    return candidate;
  }
  async function ownedRecord(identityContext, payloadId, purpose, operation, allowInactive = false, allowMissingCandidate = false) {
    safeId(payloadId, "Payload ID");
    if (!Object.hasOwn(PURPOSES, purpose)) throw new TypeError("Payload purpose is not permitted");
    const candidate = await activeCandidate(identityContext, true);
    if (!candidate && !allowMissingCandidate) return null;
    const record = await payloadRepository.getOwned({
      payloadId, ownerUserId: identityContext.ownerUserId, candidateId: candidate?.candidateId ?? null, purpose
    });
    if (!record || record.payloadId !== payloadId || record.purpose !== purpose ||
        (candidate && record.candidateId !== candidate.candidateId) || record.ownerUserId !== identityContext.ownerUserId) return null;
    const policy = PURPOSES[purpose];
    const createdAt = utc(record.createdAt, "Stored payload creation time");
    const expiresAt = utc(record.expiresAt, "Stored payload expiry time");
    if (expiresAt !== expiry(createdAt, policy.retentionDays)) return null;
    if (!allowInactive && (!candidate || candidate.candidateStatus !== "ACTIVE" || candidate.consentStatus !== "ACTIVE" ||
        !requireOwner(identityContext, { ...record, candidateStatus: candidate.candidateStatus }, operation))) return null;
    return { candidate, record };
  }

  return Object.freeze({
    async create(input) {
      exactObject(input, ["identityContext","purpose","plaintext","payloadId","intakeId"], "Payload create input", ["payloadId","intakeId"]);
      const { identityContext, purpose, plaintext } = input;
      const policy = PURPOSES[purpose];
      if (!policy) throw new TypeError("Payload purpose is not permitted");
      const candidate = await activeCandidate(identityContext);
      if (!candidate) return Object.freeze({ status: "DENIED" });
      if (typeof plaintext !== "string" || !plaintext.trim()) throw new TypeError("Payload plaintext must be non-empty text");
      if (new TextEncoder().encode(plaintext).byteLength > policy.maximumBytes) throw new TypeError("Payload exceeds its purpose size limit");
      const createdAt = utc(clock.now(), "Payload creation time");
      const payloadId = safeId(input.payloadId === undefined ? idGenerator.next() : input.payloadId, "Payload ID");
      const expiresAt = expiry(createdAt, policy.retentionDays);
      const sealed = await sealer.seal({
        payloadId, ownerUserId: identityContext.ownerUserId, purpose,
        keyId: activeKeyId, plaintext, createdAt, expiresAt
      });
      if (purpose === "IN_PROGRESS_CV_ANSWERS" && (typeof input.intakeId !== "string" || !input.intakeId.trim())) throw new TypeError("An active CV intake ID is required for in-progress CV answers");
      if (purpose !== "IN_PROGRESS_CV_ANSWERS" && input.intakeId !== undefined) throw new TypeError("CV intake linkage is only valid for in-progress CV answers");
      const inserted = await payloadRepository.insert({ ...sealed, expiresAt, candidateId: candidate.candidateId, intakeId: input.intakeId ?? null });
      if (inserted === false) {
        const existing = await payloadRepository.getOwned({
          payloadId, ownerUserId: identityContext.ownerUserId, candidateId: candidate.candidateId, purpose
        });
        if (!existing || await sealer.open(cryptoRecord(existing)) !== plaintext) {
          throw new Error("Idempotent Jobs payload identity conflicts with different stored content");
        }
        return Object.freeze({ status: "ALREADY_CREATED", payloadId, purpose, expiresAt: existing.expiresAt });
      }
      return Object.freeze({ status: "CREATED", payloadId, purpose, expiresAt });
    },

    async read(input) {
      exactObject(input, ["identityContext", "payloadId", "purpose"], "Payload read input");
      const { identityContext, payloadId, purpose } = input;
      const found = await ownedRecord(identityContext, payloadId, purpose, "READ", true);
      if (!found) return null;
      const now = utc(clock.now(), "Payload read time");
      if (found.record.erasedAt !== null || found.record.expiresAt <= now) {
        if (found.record.erasedAt === null) {
          const erased = sealer.erase(cryptoRecord(found.record), now);
          await payloadRepository.replaceOwned({
            payloadId, ownerUserId: identityContext.ownerUserId, candidateId: found.candidate.candidateId, purpose,
            record: erased, expiresAt: found.record.expiresAt
          });
        }
        return null;
      }
      if (!found.candidate || found.candidate.candidateStatus !== "ACTIVE" || found.candidate.consentStatus !== "ACTIVE") return null;
      return await sealer.open(cryptoRecord(found.record));
    },

    async erase(input) {
      exactObject(input, ["identityContext", "payloadId", "purpose"], "Payload erase input");
      const { identityContext, payloadId, purpose } = input;
      const found = await ownedRecord(identityContext, payloadId, purpose, "DELETE", true, true);
      if (!found) return Object.freeze({ erased: false });
      const now = utc(clock.now(), "Payload erasure time");
      const erased = sealer.erase(cryptoRecord(found.record), now);
      const changed = await payloadRepository.replaceOwned({
        payloadId, ownerUserId: identityContext.ownerUserId, candidateId: found.record.candidateId, purpose,
        record: erased, expiresAt: found.record.expiresAt
      });
      return Object.freeze({ erased: changed === true, alreadyErased: found.record.erasedAt !== null });
    },

    async rewrap(input) {
      exactObject(input, ["identityContext", "payloadId", "purpose", "expectedKeyId", "newKeyId"], "Payload rewrap input");
      const { identityContext, payloadId, purpose, expectedKeyId, newKeyId } = input;
      if (typeof expectedKeyId !== "string" || !KEY_ID.test(expectedKeyId) ||
          typeof newKeyId !== "string" || !KEY_ID.test(newKeyId)) throw new TypeError("Payload key version is invalid");
      const found = await ownedRecord(identityContext, payloadId, purpose, "UPDATE");
      if (!found || found.record.erasedAt !== null || found.record.expiresAt <= utc(clock.now(), "Payload rotation time") ||
          found.record.keyId !== expectedKeyId) return Object.freeze({ rotated: false });
      const next = await sealer.rewrap(cryptoRecord(found.record), newKeyId);
      const changed = await payloadRepository.replaceOwned({
        payloadId, ownerUserId: identityContext.ownerUserId, candidateId: found.candidate.candidateId, purpose,
        record: next, expiresAt: found.record.expiresAt
      });
      return Object.freeze({ rotated: changed === true, keyId: changed === true ? newKeyId : expectedKeyId });
    }
  });
}

export const JOBS_PROTECTED_PAYLOAD_PURPOSES = Object.freeze(Object.keys(PURPOSES));
