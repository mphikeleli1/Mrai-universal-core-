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
import { createD1InterpretationJobRepository } from "../interpretation/job-repository.js";
import { createReleaseForRetry } from "../interpretation/release-for-retry.js";
import { createInterpretationRunner } from "../interpretation/runner.js";
import { createFakeInterpreter } from "../interpretation/fake-interpreter.js";
import { createCloudflareAiInterpreter } from "../interpretation/cloudflare-ai-interpreter.js";
import { createInterpretationSweeper } from "../interpretation/sweeper.js";
import { createInterpretationFailureReplyService } from "../interpretation/failure-reply-service.js";
import { selectUsageGate } from "../interpretation/usage-gates.js";
import { createD1UsageGate } from "../interpretation/d1-usage-gate.js";
import { createD1TaskRepository } from "../d1/task-repository.js";
import { createD1ProfileRepository } from "../d1/profile-repository.js";
import { createD1ErasureRepository } from "../d1/erasure-repository.js";
import { createD1PrivacyRepository } from "../d1/privacy-repository.js";
import { CAPABILITY_CATALOGUE } from "../../core/capabilities/catalogue.v1.js";
import { createD1IntakeContextProvider } from "../intake/context-provider.js";
import { createD1IntakeHandler } from "../intake/handler.js";
import { createProfilePersonaliser } from "../intake/profile-personaliser.js";
import { createPrivacyCommands } from "../intake/privacy-commands.js";
import { createPrivacyEraser } from "../intake/privacy-eraser.js";
import { createIntakeSweeper } from "../intake/sweeper.js";
import { createD1JobsConsentRepository } from "../d1/jobs-consent-repository.js";
import { createD1JobsCandidateRepository } from "../d1/jobs-candidate-repository.js";
import { createD1JobsProtectedPayloadRepository } from "../d1/jobs-protected-payload-repository.js";
import { createD1JobsPersistedEventRepository } from "../d1/jobs-persisted-event-repository.js";
import { createD1JobsCvIntakeRepository } from "../d1/jobs-cv-intake-repository.js";
import { createJobsCvIntakeFlow } from "../../core/jobs/cv-intake-flow.js";
import { createJobsPayloadExpirySweeper } from "../jobs/payload-expiry-sweeper.js";
import { createEnvelopePayloadSealer } from "../crypto/envelope-payload-sealer.js";
import { createJobsPersistedEventResolver } from "../../core/jobs/persisted-event-authority.js";
import { createJobsProtectedPayloadLifecycle } from "../../core/jobs/protected-payload-lifecycle.js";
import { createJobsWhatsAppIntake } from "../intake/jobs-whatsapp-intake.js";

export function createChannelRuntime(env, { fetchImpl = fetch, telemetry = null } = {}) {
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
  const intakeEnabled = env.CORE_REPLIES === "on";
  const acknowledgementEnabled = !intakeEnabled && env.CHANNEL_TEST_ACK === "on";
  const ingress = createChannelIngress({
    channelPort, hmac, routeRepository, conversationRepository, payloadSealer,
    inboundRepository, clock, idGenerator, lookupKeyIds, activeSealKeyId,
    acknowledgementEnabled
  });
  const outboundEnabled = env.OUTBOUND_ENABLED === "on" ? "on" : "off";
  const drain = createChannelOutboxDrainer({
    outboxRepository, routeRepository, payloadSealer, channelPort, clock, idGenerator,
    enabled: outboundEnabled
  });
  const acknowledgementService = createChannelAcknowledgementService({
    inboundRepository, outboxRepository, payloadSealer, activeSealKeyId, clock, idGenerator
  });
  const configuredGate = createD1UsageGate({
    db:env.DB,clock,idGenerator,outboxRepository,payloadSealer,activeSealKeyId,
    warningsEnabled:env.USAGE_WARNINGS
  });
  const usageGate = selectUsageGate({
    configuredGate,appEnv: env.APP_ENV,enforcement: env.USAGE_ENFORCEMENT
  });
  const baseInterpretationJobs = createD1InterpretationJobRepository(env.DB,{clock,idGenerator});
  const interpretationJobs = Object.freeze({
    ...baseInterpretationJobs,
    releaseForRetry: createReleaseForRetry(env.DB,{clock})
  });
  const taskRepository = createD1TaskRepository(env.DB,{now:()=>new Date(clock.now())});
  const capabilityRegistry = CAPABILITY_CATALOGUE;
  const contextProvider = createD1IntakeContextProvider({db:env.DB,payloadSealer,capabilityRegistry});
  const realInterpreterConfigured = env.APP_ENV === "production" || env.APP_ENV === "preview" ||
    env.AI_PRIMARY_MODEL !== undefined || env.AI_FALLBACK_MODEL !== undefined;
  const interpreterPort = realInterpreterConfigured
    ? createCloudflareAiInterpreter({ env, usageGate, enforcement: env.USAGE_ENFORCEMENT })
    : createFakeInterpreter();
  const failureReplyService=createInterpretationFailureReplyService({
    jobRepository:interpretationJobs,outboxRepository,payloadSealer,activeSealKeyId,clock,idGenerator
  });
  const interpretationRunner = createInterpretationRunner({
    jobRepository:interpretationJobs,interpreterPort,usageGate,payloadSealer,
    activeSealKeyId,clock,idGenerator,contextProvider,capabilityRegistry,failureReplyService,
    appEnv:env.APP_ENV,enforcement:env.USAGE_ENFORCEMENT,enabled:env.INTERPRETER_ENABLED
  });
  const profileRepository = createD1ProfileRepository(env.DB);
  const profilePersonaliser = createProfilePersonaliser({db:env.DB,payloadSealer,profileRepository});
  // Privacy commands ("what do you keep about me", "delete my data") stay off unless the flag
  // PRIVACY_COMMANDS is "on". They need migrations 0010 and 0011 on the database first.
  const privacyEnabled = env.PRIVACY_COMMANDS === "on";
  const privacyRepository = privacyEnabled ? createD1PrivacyRepository(env.DB) : null;
  const privacyCommands = privacyEnabled ? createPrivacyCommands({
    db:env.DB,payloadSealer,privacyRepository,hasher:hmac,hmacKeyId:activeHmacKeyId,clock,idGenerator
  }) : null;
  const privacyEraser = privacyEnabled ? createPrivacyEraser({
    privacyRepository,erasureRepository:createD1ErasureRepository(env.DB),clock,idGenerator
  }) : null;
  // Jobs dependencies are not constructed at all unless explicitly enabled.
  // The flag defaults off; approved notice text/version are mandatory when on.
  const jobsEnabled = env.JOBS_ENABLED === "on";
  let jobsIntake = null;
  let jobsPayloadExpirySweeper = null;
  if (jobsEnabled) {
    if (typeof env.JOBS_CONSENT_NOTICE_TEXT !== "string" ||
        !env.JOBS_CONSENT_NOTICE_TEXT.trim() || env.JOBS_CONSENT_NOTICE_TEXT.length > 4000 ||
        typeof env.JOBS_CONSENT_NOTICE_VERSION !== "string" ||
        !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(env.JOBS_CONSENT_NOTICE_VERSION)) {
      throw new TypeError("Approved Jobs consent notice text and version are required when JOBS_ENABLED is on");
    }
    const jobsCandidateRepository = createD1JobsCandidateRepository(env.DB);
    const jobsConsentRepository = createD1JobsConsentRepository(env.DB);
    const jobsPayloadRepository = createD1JobsProtectedPayloadRepository(env.DB);
    const jobsCvIntakeRepository = createD1JobsCvIntakeRepository(env.DB);
    const jobsCvIntakeFlow = createJobsCvIntakeFlow({ repository: jobsCvIntakeRepository, clock, idGenerator });
    jobsPayloadExpirySweeper = createJobsPayloadExpirySweeper({ db: env.DB, clock, idGenerator });
    const jobsEnvelopeSealer = createEnvelopePayloadSealer({ keyProvider });
    const jobsPersistedEventRepository = createD1JobsPersistedEventRepository(env.DB);
    const jobsPersistedEventResolver = createJobsPersistedEventResolver({
      repository: jobsPersistedEventRepository, payloadSealer
    });
    const jobsPayloadLifecycle = createJobsProtectedPayloadLifecycle({
      candidateRepository: jobsCandidateRepository, payloadRepository: jobsPayloadRepository,
      sealer: jobsEnvelopeSealer, idGenerator, clock, activeKeyId: activeSealKeyId
    });
    jobsIntake = createJobsWhatsAppIntake({
      candidateRepository: jobsCandidateRepository, consentRepository: jobsConsentRepository,
      persistedEventResolver: jobsPersistedEventResolver, payloadLifecycle: jobsPayloadLifecycle,
      cvIntakeFlow: jobsCvIntakeFlow, outboxRepository, payloadSealer, activeSealKeyId, idGenerator, clock,
      noticeText: env.JOBS_CONSENT_NOTICE_TEXT, noticeVersion: env.JOBS_CONSENT_NOTICE_VERSION
    });
  }
  const intakeHandler = createD1IntakeHandler({
    db:env.DB,taskRepository,payloadSealer,activeSealKeyId,clock,idGenerator,
    capabilityRegistry,enabled:intakeEnabled?"on":"off",profilePersonaliser,privacyCommands,jobsIntake
  });
  const intakeSweeper = createIntakeSweeper({
    db:env.DB,handler:intakeHandler,taskRepository,clock,idGenerator,
    enabled:intakeEnabled?"on":"off",privacyEraser,jobsRetention:jobsEnabled?jobsPayloadExpirySweeper:null
  });
  const interpretationSweeper = createInterpretationSweeper({
    jobRepository:interpretationJobs,runner:interpretationRunner,usageGate,failureReplyService,
    enabled:env.INTERPRETER_ENABLED
  });
  const sweeper = createChannelSweeper({
    outboxRepository, inboundRepository, acknowledgementService, drain,
    clock, idGenerator, acknowledgementEnabled, interpretationSweeper, intakeSweeper, usageGate,
    outboundEnabled, telemetry
  });
  return Object.freeze({
    channelPort, ingress, drain, sweeper, acknowledgementService, acknowledgementEnabled, outboundEnabled,
    interpretationRunner, interpretationJobs, usageGate, intakeHandler, intakeSweeper, jobsEnabled, jobsIntake, jobsPayloadExpirySweeper
  });
}
