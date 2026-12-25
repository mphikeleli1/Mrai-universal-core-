import { createIdentityService } from "../../core/identity/identity-service.js";
import { createAesGcmSealer } from "../../core/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../../core/infrastructure/crypto/hmac-hasher.js";
import { createD1IdentityRepository } from "../../core/infrastructure/d1/identity-repository.js";
import { createD1ProtectedPayloadRepository } from "../../core/infrastructure/d1/protected-payload-repository.js";
import { createD1MessageRepository } from "../../core/infrastructure/d1/message-repository.js";
import { createChannelPayloadService } from "../../core/channel/protected-payload-service.js";
import { createMessageNormalizer } from "../../core/channel/message-normalizer.js";
import { createInboundDeduplicator } from "../../core/channel/inbound-dedup.js";
import { createChannelService } from "../../core/channel/channel-service.js";
import { createOutboundService } from "../../core/channel/outbound-service.js";
import { createWhatsAppFormatAdapter } from "../../core/channel/format-adapter.js";
import { createGreenApiClient } from "./green-api-client.js";
import { createGreenApiWebhookHandler } from "./webhook-handler.js";

function decodeKey(value) {
  if(typeof value!=="string" || !value) throw new TypeError("Required key secret is missing");
  return Uint8Array.from(atob(value),character=>character.charCodeAt(0));
}
export function createWhatsAppChannelRuntime({db,env,keyProvider,clock={now:()=>new Date().toISOString()},idGenerator={next:()=>crypto.randomUUID()},fetchImpl=fetch,coreStub={handle:async()=>({reply:"I received your message. What would you like me to help you with?"})},reconciliation}) {
  if(env?.APP_ENV==="production") throw Object.assign(new Error("Batch B Core stub is test-only; production activation is blocked until Batch C installs the universal AI gate"),{code:"PRODUCTION_BLOCKED_PENDING_AI_GATE"});
  if(!db || typeof db.prepare!=="function") throw new TypeError("D1 binding is required");
  const keys=keyProvider??{
    getHmacKey:async id=>{if(id!==env.IDENTITY_LOOKUP_KEY_ID) throw new Error("Unknown identity HMAC key ID");return decodeKey(env.IDENTITY_LOOKUP_KEY_B64);},
    getEncryptionKey:async id=>{if(id!==env.PAYLOAD_ENCRYPTION_KEY_ID) throw new Error("Unknown payload encryption key ID");return decodeKey(env.PAYLOAD_ENCRYPTION_KEY_B64);}
  };
  const identityRepository=createD1IdentityRepository(db);
  const protectedPayloadRepository=createD1ProtectedPayloadRepository(db);
  const messageRepository=createD1MessageRepository(db);
  const hmac=createHmacHasher({keyProvider:keys});
  const sealer=createAesGcmSealer({keyProvider:keys});
  const identityService=createIdentityService({repository:identityRepository,hmac,clock,idGenerator});
  const payloadService=createChannelPayloadService({sealer,repository:protectedPayloadRepository,idGenerator,keyId:env.PAYLOAD_ENCRYPTION_KEY_ID,clock});
  const providerClient=createGreenApiClient({baseUrl:env.GREEN_API_BASE_URL,instanceId:env.GREEN_API_INSTANCE_ID,apiToken:env.GREEN_API_TOKEN,fetchImpl,wabaEnabled:env.GREEN_API_WABA_ENABLED==="true"});
  const outboundService=createOutboundService({repository:messageRepository,providerClient,formatAdapter:createWhatsAppFormatAdapter(),
    payloadService,idGenerator,clock,resolveRecipient:async conversationId=>(await messageRepository.getConversationRecipient(conversationId))?.external_id,
    reconciliation});
  const channelService=createChannelService({repository:messageRepository,deduplicator:createInboundDeduplicator({repository:messageRepository}),
    normalizer:createMessageNormalizer(),payloadService,coreStub,outboundService,idGenerator,clock,identityService,
    lookupKeyId:env.IDENTITY_LOOKUP_KEY_ID,provider:"green-api"});
  const webhook=createGreenApiWebhookHandler({webhookToken:"Bearer "+env.GREEN_API_WEBHOOK_TOKEN,headerName:"authorization",channelService});
  return {
    async fetch(request,context) {
      const url=new URL(request.url);
      if(url.pathname!=="/webhooks/whatsapp/green-api") return new Response("Not found",{status:404});
      return webhook(request,env,context);
    },
    channelService,
    messageRepository
  };
}
