const MAX_TEXT_LENGTH = 16000;

export function normalizeChannelMessage(event) {
  if (!event || event.kind !== "message") throw new TypeError("A message event is required");
  if (event.contentType === "text") {
    if (typeof event.content?.text !== "string" || !event.content.text.trim() || event.content.text.length > MAX_TEXT_LENGTH) {
      throw new TypeError("Invalid text message");
    }
    return Object.freeze({ type: "text", text: event.content.text.trim() });
  }
  if (event.contentType === "location") {
    const { latitude, longitude, address = null, name = null } = event.content || {};
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new TypeError("Invalid location");
    return Object.freeze({ type: "location", latitude, longitude, address, name });
  }
  if (event.contentType === "unsupported") {
    return Object.freeze({
      type: "unsupported",
      providerType: String(event.content?.providerType || "unknown").slice(0, 64),
      mimeType: typeof event.content?.mimeType === "string" ? event.content.mimeType.slice(0, 128) : null,
      fileName: typeof event.content?.fileName === "string" ? event.content.fileName.slice(0, 255) : null,
      fileSize: Number.isSafeInteger(event.content?.fileSize) && event.content.fileSize >= 0 ? event.content.fileSize : null
    });
  }
  throw new TypeError("Unsupported channel message type");
}
