import { createGreenApiChannelPort } from "./infrastructure/channel/green-api.js";
import { createChannelRuntime } from "./infrastructure/channel/runtime.js";
import { createSweepTelemetry, observeSweep } from "./infrastructure/observability/sweep-telemetry.js";
import { keepTyping } from "./infrastructure/channel/typing.js";

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
// Background work after the webhook response is cut off by the platform at about 30 seconds.
// The fast path stops starting new AI attempts that could not finish inside this budget.
const FAST_PATH_BUDGET_MS = 26000;

function response(status) {
  return new Response(null, { status });
}

async function readLimitedBody(request) {
  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
    return Object.freeze({ oversized: true });
  }
  if (!request.body) return Object.freeze({ text: "" });
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_WEBHOOK_BODY_BYTES) {
        await reader.cancel();
        return Object.freeze({ oversized: true });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return Object.freeze({ text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) });
  } catch {
    return Object.freeze({ malformed: true });
  }
}

function providerPort(env) {
  return createGreenApiChannelPort({
    config: {
      webhookToken: env.GREEN_API_WEBHOOK_TOKEN,
      instanceId: env.GREEN_API_INSTANCE_ID,
      apiToken: env.GREEN_API_API_TOKEN,
      apiUrl: env.GREEN_API_BASE_URL
    }
  });
}

function startSweepTelemetry() {
  try { return createSweepTelemetry(); } catch { return null; }
}

function observedRuntimeInputs(env, telemetry) {
  if (!telemetry) return { env, options: undefined, telemetry: null };
  try {
    const observedEnv = telemetry.wrapEnv(env);
    if (observedEnv === env) return { env, options: undefined, telemetry: null };
    return { env: observedEnv, options: { fetchImpl: telemetry.countingFetch(fetch), telemetry }, telemetry };
  } catch {
    // If the environment cannot be observed, run the sweep unobserved and emit no telemetry line for this run.
    return { env, options: undefined, telemetry: null };
  }
}

async function handleWebhook(request, env, ctx) {
  const channelPort = providerPort(env);
  let authorised = false;
  try { authorised = await channelPort.verifyRequest(request); } catch { authorised = false; }
  if (!authorised) {
    console.warn("INGRESS_UNAUTHORISED");
    return response(401);
  }

  const read = await readLimitedBody(request);
  if (read.oversized) return response(413);
  if (read.malformed) {
    console.info("INGRESS_IGNORED reason=body_unreadable");
    return response(200);
  }

  let body;
  try { body = JSON.parse(read.text); } catch {
    console.info("INGRESS_IGNORED reason=body_unreadable");
    return response(200);
  }

  const inspection = channelPort.inspectInbound(body);
  if (!inspection.event) {
    const typeSuffix = inspection.reason === "type_unhandled" ? " type=" + inspection.typeWebhook : "";
    console.info("INGRESS_IGNORED reason=" + inspection.reason + typeSuffix);
    return response(200);
  }

  try {
    const runtime = createChannelRuntime(env);
    const result = await runtime.ingress.receive(body, inspection.event);
    if (result.status === "rate_limited") {
      console.info("INGRESS_RATE_LIMITED");
      return response(200);
    }
    if (result.status === "duplicate") {
      console.info("INGRESS_DUPLICATE");
      return response(200);
    }
    if (result.status === "not_allowlisted") {
      console.info("INGRESS_NOT_ALLOWLISTED count=1 sender_shape=" + result.senderShape);
      return response(200);
    }
    if (result.status === "ignored") {
      console.info("INGRESS_IGNORED reason=parser_rejected");
      return response(200);
    }
    if (result.status === "received" || result.status === "status_recorded") {
      console.info("INGRESS_RECEIVED");
    }
    if (result.status === "received") {
      if (runtime.acknowledgementEnabled && runtime.outboundEnabled === "on") {
        try {
          await runtime.acknowledgementService.enqueuePending({
            limit: 1, eventId: result.inboundEventId
          });
        } catch {
          console.warn("ACK_ENQUEUE_FAILED");
        }
      }
      if (runtime.outboundEnabled === "on") ctx.waitUntil(runtime.drain(5));
      // Cosmetic typing dots for an approved sender whose reply is on its way. Best effort only:
      // it never throws and never delays or changes the reply path.
      if (env.INTERPRETER_ENABLED === "on" && runtime.outboundEnabled === "on" &&
          inspection.event.kind === "message" && typeof ctx?.waitUntil === "function") {
        ctx.waitUntil(keepTyping({
          config: { instanceId: env.GREEN_API_INSTANCE_ID, apiToken: env.GREEN_API_API_TOKEN, apiUrl: env.GREEN_API_BASE_URL },
          chatId: inspection.event.senderChatId
        }).catch(() => {}));
      }
      // Start work now instead of waiting for the next scheduled sweep. The response below
      // is still returned immediately; the scheduled sweep remains the backstop.
      if (env.INTERPRETER_ENABLED === "on" && typeof ctx?.waitUntil === "function") {
        ctx.waitUntil(runtime.sweeper.runInboundFastPath({ deadlineMs: Date.now() + FAST_PATH_BUDGET_MS }).catch(() => {
          console.warn("INBOUND_FAST_PATH_FAILED");
        }));
      }
    }
    return response(200);
  } catch {
    console.error("INGRESS_PERSISTENCE_FAILED");
    return response(500);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    if (request.method === "POST" && url.pathname === "/webhook/whatsapp") {
      return handleWebhook(request, env, ctx);
    }
    return response(404);
  },

  async scheduled(controller, env, ctx) {
    const telemetry = startSweepTelemetry();
    const scheduledTimeMs = typeof controller?.scheduledTime === "number" ? controller.scheduledTime : null;
    try {
      const inputs = observedRuntimeInputs(env, telemetry);
      const runtime = createChannelRuntime(inputs.env, inputs.options);
      ctx.waitUntil(observeSweep(runtime.sweeper.run(), {
        telemetry: inputs.telemetry, scheduledTimeMs, onFailure: () => console.error("CHANNEL_SWEEPER_FAILED")
      }));
    } catch {
      console.error("CHANNEL_SWEEPER_CONFIGURATION_FAILED");
    }
  }
};
