import test from "node:test";
import assert from "node:assert/strict";
import { createGreenApiChannelPort } from "../src/infrastructure/channel/green-api.js";

const config = {
  webhookToken: "webhook-secret-value-that-is-long-enough",
  instanceId: "test-instance",
  apiToken: "api-secret",
  apiUrl: "https://api.green-api.com"
};
const now = 1_800_000_000;

test("Green API verifies the complete Bearer authorization header and fails closed", async () => {
  const port = createGreenApiChannelPort({ config, now: () => now });
  assert.equal(await port.verifyRequest(new Request("https://worker.test/webhook/whatsapp", {
    headers: { Authorization: "Bearer " + config.webhookToken }
  })), true);
  for (const authorization of [null, config.webhookToken, "Basic " + config.webhookToken, "Bearer wrong"]) {
    const headers = authorization ? { Authorization: authorization } : {};
    assert.equal(await port.verifyRequest(new Request("https://worker.test/webhook/whatsapp", { headers })), false);
  }
  const unconfigured = createGreenApiChannelPort({ config: { ...config, webhookToken: "" }, now: () => now });
  assert.equal(await unconfigured.verifyRequest(new Request("https://worker.test/webhook/whatsapp", {
    headers: { Authorization: "Bearer " + config.webhookToken }
  })), false);
});

test("Green API parses incoming text and location without retaining provider URLs", () => {
  const port = createGreenApiChannelPort({ config, now: () => now });
  const text = port.parseInbound({
    typeWebhook: "incomingMessageReceived", timestamp: now, idMessage: "message-1",
    senderData: { chatId: "27820001111@c.us" },
    messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "Hello" } }
  });
  assert.equal(text.kind, "message");
  assert.equal(text.senderChatId, "27820001111@c.us");
  assert.deepEqual(text.content, { type: "text", text: "Hello" });
  const location = port.parseInbound({
    typeWebhook: "incomingMessageReceived", timestamp: now, idMessage: "message-2",
    senderData: { chatId: "27820001111@c.us" },
    messageData: { typeMessage: "locationMessage", locationMessageData: { latitude: -33.9, longitude: 18.4, address: "Cape Town" } }
  });
  assert.equal(location.contentType, "location");
  const media = port.parseInbound({
    typeWebhook: "incomingMessageReceived", timestamp: now, idMessage: "message-3",
    senderData: { chatId: "27820001111@c.us" },
    messageData: { typeMessage: "imageMessage", fileMessageData: {
      downloadUrl: "https://provider.invalid/private-download", mimeType: "image/jpeg", fileName: "photo.jpg", fileSize: 100
    } }
  });
  assert.deepEqual(media.content, { type: "unsupported", providerType: "imageMessage", mimeType: "image/jpeg", fileName: "photo.jpg", fileSize: 100 });
  assert.equal(JSON.stringify(media).includes("private-download"), false);
});

test("Green API parses delivery status events and rejects stale, malformed, group and unknown events", () => {
  const port = createGreenApiChannelPort({ config, now: () => now });
  assert.deepEqual(port.parseInbound({
    typeWebhook: "outgoingMessageStatus", timestamp: now, idMessage: "out-1", status: "delivered"
  }), {
    kind: "status", provider: "GREEN_API", channel: "whatsapp",
    providerMessageId: "out-1", providerStatus: "delivered", providerTimestamp: now
  });
  assert.equal(port.parseInbound({ typeWebhook: "outgoingMessageStatus", timestamp: now, idMessage: "x" }), null);
  assert.equal(port.parseInbound({ typeWebhook: "incomingMessageReceived", timestamp: now - 90001, idMessage: "old" }), null);
  assert.equal(port.parseInbound({ typeWebhook: "outgoingMessageStatus", timestamp: now + 301, idMessage: "future", status: "delivered" }), null);
  assert.equal(port.parseInbound({ typeWebhook: "outgoingMessageStatus", timestamp: now + 299, idMessage: "near-future", status: "delivered" }).providerMessageId, "near-future");
  assert.equal(port.parseInbound({ typeWebhook: "outgoingMessageStatus", timestamp: now, idMessage: "long-status", status: "x".repeat(65) }), null);
  assert.equal(port.parseInbound({ typeWebhook: "someOtherWebhook", timestamp: now, idMessage: "x" }), null);
  assert.equal(port.parseInbound({
    typeWebhook: "incomingMessageReceived", timestamp: now, idMessage: "group",
    senderData: { chatId: "123@g.us" }, messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "x" } }
  }), null);
});

test("Green API send maps accepted, rejected, unknown and template outcomes without leaking credentials", async () => {
  let captured;
  const port = createGreenApiChannelPort({
    config,
    fetchImpl: async (url, init) => {
      captured = { url: String(url), body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ idMessage: "provider-out-1" }), { status: 200 });
    }
  });
  const result = await port.send({
    deliveryClass: "session", recipient: "27820001111@c.us", text: "Received"
  });
  assert.deepEqual(result, { outcome: "accepted", providerMessageId: "provider-out-1" });
  assert.equal(captured.body.chatId, "27820001111@c.us");
  assert.equal(captured.body.message, "Received");
  assert.equal(captured.url.includes(config.apiToken), true);
  assert.deepEqual(await port.send({
    deliveryClass: "template", recipient: "27820001111@c.us", text: "Template"
  }), { outcome: "rejected", reason: "TEMPLATE_UNSUPPORTED" });

  const timeout = createGreenApiChannelPort({
    config, fetchImpl: async () => { throw new Error("simulated timeout"); }
  });
  assert.equal((await timeout.send({
    deliveryClass: "session", recipient: "27820001111@c.us", text: "Received"
  })).outcome, "unknown");

  const rejected = createGreenApiChannelPort({
    config, fetchImpl: async () => new Response("bad", { status: 400 })
  });
  assert.equal((await rejected.send({
    deliveryClass: "session", recipient: "27820001111@c.us", text: "Received"
  })).outcome, "rejected");

  let forbiddenHostCalled = false;
  const forbiddenHost = createGreenApiChannelPort({ config: { ...config, apiUrl: "https://api.attacker.example" }, fetchImpl: async () => { forbiddenHostCalled = true; return new Response("ok"); } });
  assert.deepEqual(await forbiddenHost.send({ deliveryClass: "session", recipient: "27820001111@c.us", text: "Received" }), { outcome: "rejected", reason: "INVALID_PROVIDER_URL" });
  assert.equal(forbiddenHostCalled, false);
});

test("Green API provider send uses a 15-second abort signal and maps abort to ambiguous transport", async () => {
  const originalTimeout = AbortSignal.timeout;
  const controller = new AbortController();
  AbortSignal.timeout = milliseconds => { assert.equal(milliseconds, 15000); return controller.signal; };
  try {
    const port = createGreenApiChannelPort({ config, fetchImpl: async (_url, init) => {
      assert.equal(init.signal, controller.signal);
      await new Promise((resolve, reject) => {
        if (init.signal.aborted) return reject(new Error("aborted"));
        init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }});
    const pending = port.send({ deliveryClass: "session", recipient: "27820001111@c.us", text: "Received" });
    controller.abort();
    assert.deepEqual(await pending, { outcome: "unknown", reason: "PROVIDER_TRANSPORT_AMBIGUOUS" });
  } finally { AbortSignal.timeout = originalTimeout; }
});
