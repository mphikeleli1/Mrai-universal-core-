const TERMINAL = new Set(["SENT_ACCEPTED","FAILED_FINAL","UNKNOWN"]);

export function claimPendingMessage(message, { leaseExpiresAt, fencingToken }) {
  if (!message || message.status !== "PENDING") return null;
  if (typeof fencingToken !== "string" || !fencingToken || typeof leaseExpiresAt !== "string" || !leaseExpiresAt) {
    throw new TypeError("A lease expiry and fencing token are required");
  }
  return Object.freeze({
    ...message,
    status: "SENDING",
    leaseExpiresAt,
    fencingToken,
    attemptCount: message.attemptCount + 1,
    version: message.version + 1
  });
}

export function settleSend(message, { fencingToken, outcome, providerMessageId = null }) {
  if (!message || message.status !== "SENDING" || message.fencingToken !== fencingToken) {
    return Object.freeze({ applied: false, reason: "STALE_FENCING_TOKEN" });
  }
  if (!["accepted","rejected","unknown"].includes(outcome)) throw new TypeError("Invalid send outcome");
  const status = outcome === "accepted" ? "SENT_ACCEPTED" : outcome === "rejected" ? "FAILED_FINAL" : "UNKNOWN";
  if (TERMINAL.has(message.status)) return Object.freeze({ applied: false, reason: "TERMINAL_STATE" });
  if (status === "SENT_ACCEPTED" && (typeof providerMessageId !== "string" || !providerMessageId)) {
    throw new TypeError("Accepted send requires provider message ID");
  }
  return Object.freeze({
    applied: true,
    message: Object.freeze({
      ...message, status, providerMessageId: status === "SENT_ACCEPTED" ? providerMessageId : null,
      leaseExpiresAt: null, fencingToken: null, version: message.version + 1
    })
  });
}

export function expiredSendingOutcome(message, now) {
  if (!message || message.status !== "SENDING" || Date.parse(message.leaseExpiresAt) > Date.parse(now)) return null;
  // An expired lease cannot prove the provider did not receive the send.
  return Object.freeze({ ...message, status: "UNKNOWN", leaseExpiresAt: null, fencingToken: null, version: message.version + 1 });
}
