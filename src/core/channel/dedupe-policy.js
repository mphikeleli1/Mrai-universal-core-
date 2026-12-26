export function inboundDedupeKey(event) {
  if (!event || typeof event.providerMessageId !== "string" || !event.providerMessageId) {
    throw new TypeError("Provider message ID is required for deduplication");
  }
  if (event.kind === "message") return "message:" + event.providerMessageId;
  if (event.kind === "status" && typeof event.providerStatus === "string" && event.providerStatus) {
    return "status:" + event.providerMessageId + ":" + event.providerStatus;
  }
  throw new TypeError("Unsupported channel event for deduplication");
}
