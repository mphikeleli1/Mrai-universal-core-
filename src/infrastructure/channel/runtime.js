import { createEnvKeyProvider } from "../crypto/env-key-provider.js";
import { createAesGcmSealer } from "../crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../crypto/hmac-hasher.js";
import { createGreenApiChannelPort } from "./green-api.js";
import { createChannelOutboxDrainer } from "./outbox-drainer.js";
import { createChannelAcknowledgementService } from "./acknowledgement-service.js";
import { createChannelSweeper } from "./sweeper.js";
import { createChannelIngress } from "../../core/channel/ingress-orchestrator.js";
import { createD1ChannelRouteRepository } from "../d1/channel-route-repository.js";
import { createD1ChannelConversationRepository } from "../d1/channel-conversation-repository.js";
import { createD1ChannelInboundRepository } from "../d1/channel-inbound-repository.js";
import { createD1ChannelOutboxRepository } from "../d1/channel-outbox-repository.js";

export function createChannelRuntime(env, { fetchImpl = fetch } = {}) {
  if (!env?.DB) throw new TypeError("D1 binding DB is required");
  const keyProvider = createEnvKeyProvider(env);
  const lookupKeyIds = keyProvider.getHmacKeyIds();
  const activeHmacKeyId = keyProvider.getActiveHmacKeyId();
  if (!lookupKeyIds.includes(activeHmacKeyId)) throw new TypeError("Active HMAC key must be present in the configured key map");
  const activeSealKeyId = keyProvider.getActiveSealKeyId();
  const clock = Object.freeze({ now: () => new Date().toISOString() });
  const idGenerator = Object.freeze({ next: () => globalThis.crypto.randomUUID() });
  const hmac = createHmacHasher({ keyProvider });
  const payloadSealer = createAesGcmSealer({ keyProvider });
  const channelPort = createGreenApiChannelPort({
    config: {
      webhookToken: env.GREEN_API_WEBHOOK_TOKEN,
      instanceId: env.GREEN_API_INSTANCE_ID,
      apiToken: env.GREEN_API_API_TOKEN,
      apiUrl: env.GREEN_API_BASE_URL
    },
    fetchImpl
  });
  const routeRepository = createD1ChannelRouteRepository(env.DB);
  const conversationRepository = createD1ChannelConversationRepository(env.DB);
  const inboundRepository = createD1ChannelInboundRepository(env.DB);
  const outboxRepository = createD1ChannelOutboxRepository(env.DB);
  const acknowledgementEnabled = env.CHANNEL_TEST_ACK === "on";
  const ingress = createChannelIngress({
    channelPort, hmac, routeRepository, conversationRepository, payloadSealer,
    inboundRepository, clock, idGenerator, lookupKeyIds, activeSealKeyId,
    acknowledgementEnabled
  });
  const drain = createChannelOutboxDrainer({
    outboxRepository, routeRepository, payloadSealer, channelPort, clock, idGenerator
  });
  const acknowledgementService = createChannelAcknowledgementService({
    inboundRepository, outboxRepository, payloadSealer, activeSealKeyId, clock, idGenerator
  });
  const sweeper = createChannelSweeper({
    outboxRepository, inboundRepository, acknowledgementService, drain,
    clock, idGenerator, acknowledgementEnabled
  });
  return Object.freeze({
    channelPort, ingress, drain, sweeper, acknowledgementService, acknowledgementEnabled
  });
}
