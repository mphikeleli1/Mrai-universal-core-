import { utcTimestamp } from "../ports/index.js";
export function createIdempotencyService({ repository, clock, idGenerator }) {
  if (!repository?.claim || !repository?.complete || !clock?.now || !idGenerator?.next) {
    throw new TypeError("Idempotency ports missing");
  }
  return {
    async claim({ key, ownerUserId, operation, requestHash, leaseMs = 30000 }) {
      if (!key || !ownerUserId || !operation || !requestHash ||
          !Number.isSafeInteger(leaseMs) || leaseMs < 1000) throw new TypeError("Invalid idempotency claim");
      const nowIso = utcTimestamp(clock);
      const now = Date.parse(nowIso);
      const leaseToken = idGenerator.next();
      const leaseExpiresAt = new Date(now + leaseMs).toISOString();
      const record = await repository.claim({
        key, ownerUserId, operation, requestHash, leaseToken, now: nowIso, leaseExpiresAt
      });
      if (record.ownerUserId !== ownerUserId || record.operation !== operation || record.requestHash !== requestHash) {
        throw Object.assign(new Error("Idempotency key reused for a different request"), { code: "IDEMPOTENCY_CONFLICT" });
      }
      if (record.status === "completed") return { status: "completed", responsePayloadId: record.responsePayloadId };
      if (record.leaseToken !== leaseToken) {
        throw Object.assign(new Error("Operation already in progress"), {
          code: Date.parse(record.leaseExpiresAt) > now ? "LEASE_HELD" : "LEASE_RACE"
        });
      }
      return { status: "claimed", leaseToken };
    },
    async complete({ key, leaseToken, responsePayloadId }) {
      return repository.complete({ key, leaseToken, responsePayloadId, now: utcTimestamp(clock) });
    }
  };
}
