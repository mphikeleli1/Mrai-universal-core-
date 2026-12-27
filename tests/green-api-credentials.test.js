import test from "node:test";
import assert from "node:assert/strict";
import { checkGreenApiCredentials } from "../scripts/check-green-api-credentials.js";

const env = {
  GREEN_API_INSTANCE_ID: "1234567890",
  GREEN_API_API_TOKEN: "api-token-value-that-is-long-enough",
  GREEN_API_BASE_URL: "https://api.green-api.com"
};

test("Green API credential check performs only the documented read-only GetSettings request", async () => {
  let captured;
  const result = await checkGreenApiCredentials({
    env,
    fetchImpl: async (url, init) => {
      captured = { url: new URL(url), init };
      return new Response(JSON.stringify({ wid: "27820001111@c.us", webhookUrl: "" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
  assert.deepEqual(result, { hostname: "api.green-api.com" });
  assert.equal(captured.init.method, "GET");
  assert.equal(captured.init.redirect, "error");
  assert.equal(captured.url.pathname, "/waInstance1234567890/getSettings/api-token-value-that-is-long-enough");
  assert.equal(captured.url.hostname, "api.green-api.com");
  assert.equal(captured.init.cache, "no-store");
});

test("Green API credential check rejects unapproved hosts before making a request", async () => {
  let called = false;
  await assert.rejects(
    checkGreenApiCredentials({
      env: { ...env, GREEN_API_BASE_URL: "https://api.attacker.example" },
      fetchImpl: async () => { called = true; return new Response("{}"); }
    }),
    /not an approved HTTPS API host/
  );
  assert.equal(called, false);
});

test("Green API credential check rejects HTTP errors without exposing provider response content", async () => {
  const sensitiveBody = "provider-secret-response";
  await assert.rejects(
    checkGreenApiCredentials({
      env,
      fetchImpl: async () => new Response(sensitiveBody, { status: 401 })
    }),
    error => {
      assert.match(error.message, /non-success status/);
      assert.doesNotMatch(error.message, /provider-secret-response|api-token-value/);
      return true;
    }
  );
});

test("Green API credential check rejects invalid settings payloads", async () => {
  await assert.rejects(
    checkGreenApiCredentials({
      env,
      fetchImpl: async () => new Response(JSON.stringify({ error: "bad credentials" }), { status: 200 })
    }),
    /documented shape/
  );
});

test("Green API credential check rejects missing and malformed credentials without exposing values", async () => {
  await assert.rejects(checkGreenApiCredentials({ env: { ...env, GREEN_API_INSTANCE_ID: "" } }), /instance ID is missing or invalid/);
  await assert.rejects(checkGreenApiCredentials({ env: { ...env, GREEN_API_API_TOKEN: "short" } }), /API token is missing or invalid/);
  await assert.rejects(checkGreenApiCredentials({ env: { ...env, GREEN_API_BASE_URL: "http://api.green-api.com" } }), /not an approved HTTPS API host/);
});
