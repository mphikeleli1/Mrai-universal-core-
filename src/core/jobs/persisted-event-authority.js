const VERIFIED_EVENTS = new WeakSet();
const MESSAGE_TEXT = new WeakMap();

/**
 * Core-owned resolver for asynchronous Jobs work. It creates a distinct,
 * non-serializable proof only after the D1 repository has verified the
 * interpretation/event/owner/conversation/exact-route chain.
 *
 * The ingress WeakSet issuer is deliberately untouched.
 */
export function createJobsPersistedEventResolver({ repository, payloadSealer }) {
  if (typeof repository?.getForInterpretation !== "function" ||
      typeof payloadSealer?.open !== "function") {
    throw new TypeError("Persisted Jobs event resolver dependencies are incomplete");
  }
  return Object.freeze({
    async resolve(interpretationId) {
      const row = await repository.getForInterpretation(interpretationId);
      if (!row || row.channel !== "whatsapp" ||
          row.providerEventType !== "incomingMessageReceived" ||
          !row.routeId || !row.ownerUserId || !row.inboundEventId ||
          !row.conversationId || !row.receivedAt ||
          row.sealed?.ownerUserId !== row.ownerUserId ||
          row.sealed?.payloadId === undefined ||
          row.sealed?.purpose !== "whatsapp-inbound") return null;
      let normalized;
      try {
        normalized = JSON.parse(await payloadSealer.open(row.sealed));
      } catch {
        return null;
      }
      if (!normalized || normalized.type !== "text" ||
          typeof normalized.text !== "string" || !normalized.text.trim()) return null;
      const proof = Object.freeze({
        version: 1,
        channel: "whatsapp",
        ownerUserId: row.ownerUserId,
        inboundEventId: row.inboundEventId,
        conversationId: row.conversationId,
        routeId: row.routeId,
        receivedAt: row.receivedAt
      });
      VERIFIED_EVENTS.add(proof);
      MESSAGE_TEXT.set(proof, normalized.text);
      return proof;
    }
  });
}

export function isVerifiedPersistedJobsEventProof(value) {
  return Boolean(value && typeof value === "object" && VERIFIED_EVENTS.has(value));
}

/** Internal Core accessor; callers must first validate the opaque proof. */
export function getVerifiedPersistedJobsEventMessageText(value) {
  if (!isVerifiedPersistedJobsEventProof(value)) {
    throw new TypeError("A Core-verified persisted Jobs event proof is required");
  }
  return MESSAGE_TEXT.get(value) ?? null;
}
