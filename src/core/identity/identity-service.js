import { utcTimestamp } from "../ports/index.js";
export function createIdentityService({ repository, hmac, clock, idGenerator }) {
  if (!repository?.insert || !repository?.findByLookupHash || !hmac?.digest ||
      !clock?.now || !idGenerator?.next) throw new TypeError("Identity ports missing");
  return {
    async create({ externalSubject, keyId }) {
      if (typeof externalSubject !== "string" || !externalSubject.trim() || !keyId) {
        throw new TypeError("Subject and key id required");
      }
      const lookupHash = await hmac.digest(keyId, externalSubject);
      const existing = await repository.findByLookupHash(lookupHash);
      if (existing) return existing;
      const now = utcTimestamp(clock);
      const identity = {
        userId: idGenerator.next(), lookupHash, lookupKeyId: keyId,
        status: "active", createdAt: now, updatedAt: now, version: 1
      };
      await repository.insert(identity);
      return identity;
    },
    async resolve({ externalSubject, keyId }) {
      if (typeof externalSubject !== "string" || !externalSubject.trim() || !keyId) return null;
      const hash = await hmac.digest(keyId, externalSubject);
      const identity = await repository.findByLookupHash(hash);
      return identity?.status === "active" ? identity : null;
    }
  };
}
