const MAX_EVENT_AGE_SECONDS = 25 * 60 * 60;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function providerTimestamp(value) {
  const timestamp = Number(value);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  return timestamp;
}

function senderChatId(value) {
  if (typeof value !== "string" || !/^\d{8,15}@c\.us$/.test(value)) return null;
  return value;
}

export function createGreenApiChannelPort({ config, fetchImpl = fetch, cryptoImpl = globalThis.crypto, now = () => Math.floor(Date.now() / 1000) }) {
  if (!config || typeof config !== "object") throw new TypeError("Green API configuration is required");

  return Object.freeze({
    async verifyRequest(request) {
      const token = config.webhookToken;
      if (typeof token !== "string" || token.length < 32) return false;
      const supplied = request?.headers?.get?.("Authorization");
      return constantTimeEqual(supplied, "Bearer " + token);
    },

    inspectInbound(body) {
      const envelope = object(body);
      if (!envelope) return Object.freeze({ event: null, reason: "type_unhandled", typeWebhook: "other" });
      const type = envelope.typeWebhook;
      if (type !== "incomingMessageReceived" && type !== "outgoingMessageStatus") {
        const knownTypes = new Set([
          "outgoingMessageReceived", "outgoingMessageStatus", "incomingMessageReceived",
          "outgoingMessage", "incomingMessage", "stateInstanceChanged", "deviceInfo",
          "incomingCall", "outgoingAPIMessageReceived"
        ]);
        return Object.freeze({ event: null, reason: "type_unhandled", typeWebhook: knownTypes.has(type) ? type : "other" });
      }
      const timestamp = providerTimestamp(envelope.timestamp);
      if (!timestamp || timestamp < now() - MAX_EVENT_AGE_SECONDS || timestamp > now() + 300) {
        return Object.freeze({ event: null, reason: "bad_timestamp" });
      }
      const idMessage = typeof envelope.idMessage === "string" && envelope.idMessage.trim()
        ? envelope.idMessage.trim() : null;
      if (!idMessage) return Object.freeze({ event: null, reason: "no_message_id" });

      if (type === "outgoingMessageStatus") {
        if (typeof envelope.status !== "string" || !envelope.status.trim() || envelope.status.length > 64) {
          return Object.freeze({ event: null, reason: "text_missing" });
        }
        return Object.freeze({ event: Object.freeze({
          kind: "status",
          provider: "GREEN_API",
          channel: "whatsapp",
          providerMessageId: idMessage,
          providerStatus: envelope.status,
          providerTimestamp: timestamp
        }) });
      }

      const senderData = object(envelope.senderData);
      const rawChatId = senderData?.chatId;
      let senderShape = "missing";
      if (typeof rawChatId === "string" && rawChatId.length > 0) {
        if (/^\d{8,15}@c\.us$/.test(rawChatId)) senderShape = "c_us_ok";
        else if (/@g\.us$/.test(rawChatId)) senderShape = "g_us";
        else if (/@lid$/.test(rawChatId)) senderShape = "lid";
        else senderShape = "other";
      }
      const chatId = senderChatId(rawChatId);
      if (!chatId) return Object.freeze({ event: null, reason: "sender_shape=" + senderShape });

      const messageData = object(envelope.messageData) || {};
      const messageType = typeof messageData.typeMessage === "string" ? messageData.typeMessage : "unknown";
      let content;
      let contentType = "text";
      if (messageType === "textMessage") {
        const textData = object(messageData.textMessageData);
        const text = textData?.textMessage ?? textData?.text;
        if (typeof text !== "string" || !text.trim()) return Object.freeze({ event: null, reason: "text_missing" });
        content = { type: "text", text };
      } else if (messageType === "locationMessage") {
        const location = object(messageData.locationMessageData);
        const latitude = Number(location?.latitude);
        const longitude = Number(location?.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
          return Object.freeze({ event: null, reason: "text_missing" });
        }
        contentType = "location";
        content = {
          type: "location",
          latitude,
          longitude,
          address: typeof location.address === "string" ? location.address : null,
          name: typeof location.name === "string" ? location.name : null
        };
      } else {
        const file = object(messageData.fileMessageData) || {};
        contentType = "unsupported";
        content = {
          type: "unsupported",
          providerType: messageType,
          mimeType: typeof file.mimeType === "string" ? file.mimeType : null,
          fileName: typeof file.fileName === "string" ? file.fileName : null,
          fileSize: Number.isSafeInteger(Number(file.fileSize)) ? Number(file.fileSize) : null
        };
      }

      return Object.freeze({ event: Object.freeze({
        kind: "message",
        provider: "GREEN_API",
        channel: "whatsapp",
        providerMessageId: idMessage,
        senderChatId: chatId,
        providerTimestamp: timestamp,
        contentType,
        content
      }) });
    },

    parseInbound(body) {
      return this.inspectInbound(body).event;
    },

    async send(outboundMessage) {
      if (outboundMessage?.deliveryClass === "template") return Object.freeze({ outcome: "rejected", reason: "TEMPLATE_UNSUPPORTED" });
      if (outboundMessage?.deliveryClass !== "session" ||
          typeof outboundMessage.recipient !== "string" ||
          !/^\d{8,15}@c\.us$/.test(outboundMessage.recipient) ||
          typeof outboundMessage.text !== "string" || !outboundMessage.text.trim()) {
        return Object.freeze({ outcome: "rejected", reason: "INVALID_OUTBOUND_MESSAGE" });
      }
      const { instanceId, apiToken, apiUrl } = config;
      if (![instanceId, apiToken, apiUrl].every(value => typeof value === "string" && value.length > 0)) {
        return Object.freeze({ outcome: "rejected", reason: "PROVIDER_NOT_CONFIGURED" });
      }
      let url;
      try {
        const base = new URL(apiUrl);
        const hostname = base.hostname.toLowerCase();
        const isIpLiteral = hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
        const allowedProviderHost = ["green-api.com", "greenapi.com"].some(suffix => hostname === suffix || hostname.endsWith("." + suffix));
        if (base.protocol !== "https:" || base.username || base.password || isIpLiteral || hostname === "localhost" || hostname.endsWith(".localhost") || !allowedProviderHost) return Object.freeze({ outcome: "rejected", reason: "INVALID_PROVIDER_URL" });
        url = new URL(`/waInstance${encodeURIComponent(instanceId)}/sendMessage/${encodeURIComponent(apiToken)}`, base);
      } catch {
        return Object.freeze({ outcome: "rejected", reason: "INVALID_PROVIDER_URL" });
      }
      let response;
      try {
        response = await fetchImpl(url.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: outboundMessage.recipient, message: outboundMessage.text }),
          signal: AbortSignal.timeout(15000)
        });
      } catch {
        return Object.freeze({ outcome: "unknown", reason: "PROVIDER_TRANSPORT_AMBIGUOUS" });
      }
      if (response.status >= 500 || response.status === 408 || response.status === 429) {
        return Object.freeze({ outcome: "unknown", reason: "PROVIDER_RESPONSE_AMBIGUOUS" });
      }
      if (response.status >= 400 && response.status < 500) return Object.freeze({ outcome: "rejected", httpStatus: response.status, reason: "PROVIDER_REJECTED" });
      if (!response.ok) return Object.freeze({ outcome: "unknown", reason: "PROVIDER_RESPONSE_AMBIGUOUS" });
      let result;
      try { result = await response.json(); } catch {
        return Object.freeze({ outcome: "unknown", reason: "PROVIDER_RESPONSE_INVALID" });
      }
      if (typeof result?.idMessage !== "string" || !result.idMessage) {
        return Object.freeze({ outcome: "unknown", reason: "PROVIDER_RECEIPT_MISSING" });
      }
      return Object.freeze({ outcome: "accepted", providerMessageId: result.idMessage });
    }
  });
}

export const GREEN_API_REPLAY_WINDOW_SECONDS = MAX_EVENT_AGE_SECONDS;
