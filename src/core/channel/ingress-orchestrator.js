import { inboundEventContract } from "../contracts/inbound-event.js";
import { normalizeChannelMessage } from "./message-normalizer.js";
import { inboundDedupeKey } from "./dedupe-policy.js";

const TRUSTED_IDENTITY_CONTEXTS = new WeakSet();
const TRUSTED_MESSAGE_TEXT = new WeakMap();
function issueTrustedIdentityContext(input) {
  const context = Object.freeze({ version: 1, channel: "whatsapp", ownerUserId: input.ownerUserId, conversationId: input.conversationId, inboundEventId: input.inboundEventId, receivedAt: input.receivedAt });
  TRUSTED_IDENTITY_CONTEXTS.add(context);
  TRUSTED_MESSAGE_TEXT.set(context, input.messageText);
  return context;
}
export function isAuthenticatedChannelIdentityContext(value) { return Boolean(value && typeof value === "object" && TRUSTED_IDENTITY_CONTEXTS.has(value)); }
function asciiCaseFold(value) {
  return value.replace(/[a-z]/gu, character => character.toUpperCase());
}

// Raw inbound text never leaves this module. Callers can ask only whether the
// authenticated message exactly matches the Core-owned consent phrase.
export function matchesAuthenticatedChannelConsentPhrase(value, expectedPhrase) {
  if (!isAuthenticatedChannelIdentityContext(value)) throw new TypeError("A trusted ingress identity context is required");
  if (typeof expectedPhrase !== "string") return false;
  const messageText = TRUSTED_MESSAGE_TEXT.get(value);
  return typeof messageText === "string" && asciiCaseFold(messageText) === asciiCaseFold(expectedPhrase);
}

export function createChannelIngress({
  channelPort, hmac, routeRepository, conversationRepository, payloadSealer,
  inboundRepository, clock, idGenerator, lookupKeyIds, activeSealKeyId, acknowledgementEnabled = false
}) {
  for (const [name, methods] of Object.entries({
    channelPort: ["parseInbound"],
    hmac: ["digest"],
    routeRepository: ["findActiveByLookupHashes"],
    conversationRepository: ["findOrCreateActive"],
    payloadSealer: ["seal"],
    inboundRepository: ["insertMessage","insertStatus","countRecentMessages"]
  })) {
    const target = ({ channelPort, hmac, routeRepository, conversationRepository, payloadSealer, inboundRepository })[name];
    if (!target || methods.some(method => typeof target[method] !== "function")) throw new TypeError("Incomplete " + name);
  }
  if (typeof clock?.now !== "function" || typeof idGenerator?.next !== "function" || !Array.isArray(lookupKeyIds) || lookupKeyIds.length < 1 || lookupKeyIds.length > 3 || lookupKeyIds.some(id => typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{2,31}$/.test(id)) || new Set(lookupKeyIds).size !== lookupKeyIds.length || typeof activeSealKeyId !== "string" || !/^[a-z0-9][a-z0-9-]{2,31}$/.test(activeSealKeyId)) throw new TypeError("Clock, ID generator, configured HMAC key IDs and active seal key ID are required");

  return Object.freeze({
    async receive(body, parsedEvent) {
      const event = parsedEvent === undefined ? channelPort.parseInbound(body) : parsedEvent;
      if (!event) return Object.freeze({ status: "ignored" });
      if (event.kind === "status") {
        const receivedAt = clock.now();
        const canonical = inboundEventContract({
          eventId: idGenerator.next(), channel: "whatsapp", provider: "GREEN_API",
          providerMessageId: event.providerMessageId, eventType: "outgoingMessageStatus",
          providerStatus: event.providerStatus, ownerUserId: null,
          conversationId: null, payloadId: null,
          providerTimestamp: event.providerTimestamp, receivedAt
        });
        const evidence = {
          evidenceId: idGenerator.next(), channel: "whatsapp",
          providerMessageId: event.providerMessageId, providerStatus: event.providerStatus,
          receivedAt
        };
        await inboundRepository.insertStatus({ event: canonical, evidence });
        return Object.freeze({ status: "status_recorded" });
      }

      const senderNumber = event.senderChatId.replace(/@c\.us$/, "");
      const lookupHashes = await Promise.all(lookupKeyIds.map(async keyId => ({ keyId, lookupHash: await hmac.digest(keyId, senderNumber) })));
      const route = await routeRepository.findActiveByLookupHashes(lookupHashes);
      if (!route || route.status !== "active") {
        const digits = senderNumber.length;
        return Object.freeze({ status: "not_allowlisted", senderShape: "c_us_digits_len=" + digits });
      }
      const receivedAt = clock.now();
      const conversation = await conversationRepository.findOrCreateActive({
        ownerUserId: route.ownerUserId, channel: "whatsapp", conversationId: idGenerator.next(), at: receivedAt
      });
      const windowStart = new Date(Date.parse(receivedAt) - 60_000).toISOString();
      const recentMessageCount = await inboundRepository.countRecentMessages({
        conversationId: conversation.conversationId, since: windowStart
      });
      if (recentMessageCount >= 30) return Object.freeze({ status: "rate_limited" });

      const normalized = normalizeChannelMessage(event);
      const payloadId = idGenerator.next();
      const sealed = await payloadSealer.seal({
        ownerUserId: route.ownerUserId, payloadId, purpose: "whatsapp-inbound",
        plaintext: JSON.stringify(normalized), keyId: activeSealKeyId
      });
      const canonical = inboundEventContract({
        eventId: idGenerator.next(), channel: "whatsapp", provider: "GREEN_API",
        providerMessageId: event.providerMessageId, eventType: "incomingMessageReceived",
        providerStatus: null, ownerUserId: route.ownerUserId,
        conversationId: conversation.conversationId, payloadId,
        providerTimestamp: event.providerTimestamp, receivedAt
      });
      const inserted = await inboundRepository.insertMessage({ event: canonical, dedupeKey: inboundDedupeKey(event), sealed });
      if (!inserted.inserted) return Object.freeze({ status: "duplicate" });
      const identityContext = issueTrustedIdentityContext({ ownerUserId: route.ownerUserId, conversationId: conversation.conversationId, inboundEventId: canonical.eventId, receivedAt, messageText: normalized.type === "text" ? normalized.text : null });
      return Object.freeze({
        status: "received",
        identityContext,
        inboundEventId: canonical.eventId,
        ownerUserId: route.ownerUserId,
        conversationId: conversation.conversationId,
        acknowledgementEnabled: Boolean(acknowledgementEnabled)
      });
    }
  });
}
