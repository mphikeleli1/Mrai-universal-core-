const ISSUED_CONTEXTS = new WeakSet();

/**
 * Internal issuer for trusted channel identity contexts.
 * Only the shared ingress should create an issuer. User text, AI proposals,
 * webhook payload fields and plain objects cannot manufacture a trusted context.
 */
export function createChannelIdentityContextIssuer() {
  return Object.freeze({
    issue(input) {
      if (!input || typeof input !== "object" ||
          typeof input.ownerUserId !== "string" || !input.ownerUserId.trim() ||
          typeof input.conversationId !== "string" || !input.conversationId.trim() ||
          typeof input.inboundEventId !== "string" || !input.inboundEventId.trim()) {
        throw new TypeError("Verified channel identity details are required");
      }
      const context = Object.freeze({
        version: 1,
        channel: "whatsapp",
        ownerUserId: input.ownerUserId,
        conversationId: input.conversationId,
        inboundEventId: input.inboundEventId
      });
      ISSUED_CONTEXTS.add(context);
      return context;
    }
  });
}

export function isAuthenticatedChannelIdentityContext(value) {
  return Boolean(value && typeof value === "object" && ISSUED_CONTEXTS.has(value));
}
