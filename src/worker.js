import { createGreenApiChannelPort } from "./infrastructure/channel/green-api.js";
import { createChannelRuntime } from "./infrastructure/channel/runtime.js";

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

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

  async scheduled(_controller, env, ctx) {
    try {
      const runtime = createChannelRuntime(env);
      ctx.waitUntil(runtime.sweeper.run().catch(() => console.error("CHANNEL_SWEEPER_FAILED")));
    } catch {
      console.error("CHANNEL_SWEEPER_CONFIGURATION_FAILED");
    }
  }
};
