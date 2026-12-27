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

test("Green API credential check accepts documented universal and four-digit instance hosts", async () => {
  for (const baseUrl of [
    "https://7107.api.greenapi.com",
    "https://7103.api.green-api.com",
    "https://api.greenapi.com"
  ]) {
    let requestedHost;
    const result = await checkGreenApiCredentials({
      env: { ...env, GREEN_API_BASE_URL: baseUrl },
      fetchImpl: async url => {
        requestedHost = new URL(url).hostname;
        return new Response(JSON.stringify({ wid: "27820001111@c.us" }), { status: 200 });
      }
    });
    assert.equal(result.hostname, new URL(baseUrl).hostname);
    assert.equal(requestedHost, new URL(baseUrl).hostname);
  }
});

test("Green API credential check rejects malformed and lookalike hosts before making a request", async () => {
  const rejected = [
    "https://7107.api.greenapi.com.evil.com",
    "https://evil7107.api.greenapi.com",
    "https://7107.api.greenapi.co",
    "https://api.greenapi.com.attacker.net",
    "http://7107.api.greenapi.com",
    "https://7107.api.greenapi.com:8443",
    "https://user@7107.api.greenapi.com",
    "https://7107.api.greenapi.com/path",
    "https://7107.api.greenapi.com?x=1",
    "https://7107.api.greenapi.com#fragment",
    "https://123.api.greenapi.com",
    "https://12345.api.greenapi.com"
  ];
  for (const baseUrl of rejected) {
    let called = false;
    await assert.rejects(
      checkGreenApiCredentials({
        env: { ...env, GREEN_API_BASE_URL: baseUrl },
        fetchImpl: async () => { called = true; return new Response("{}"); }
      }),
      /not an approved HTTPS API host/,
      baseUrl
    );
    assert.equal(called, false, baseUrl);
  }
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
