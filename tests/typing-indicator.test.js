import test from "node:test";
import assert from "node:assert/strict";
import { sendTypingIndicator, keepTyping } from "../src/infrastructure/channel/typing.js";

const config = { instanceId: "1101", apiToken: "tok", apiUrl: "https://api.green-api.com" };
const chatId = "27820000000@c.us";

test("sends a typing request to the provider", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true }; };
  assert.equal(await sendTypingIndicator({ config, chatId, fetchImpl }), true);
  assert.match(calls[0].url, /\/waInstance1101\/sendTyping\/tok$/);
  assert.deepEqual(JSON.parse(calls[0].init.body), { chatId, typingTime: 20000 });
});

test("never throws when the provider fails", async () => {
  const fetchImpl = async () => { throw new Error("network"); };
  assert.equal(await sendTypingIndicator({ config, chatId, fetchImpl }), false);
});

test("rejects bad chat ids and unsafe provider hosts without calling out", async () => {
  let called = 0;
  const fetchImpl = async () => { called++; return { ok: true }; };
  assert.equal(await sendTypingIndicator({ config, chatId: "abc", fetchImpl }), false);
  assert.equal(await sendTypingIndicator({ config: { ...config, apiUrl: "https://evil.example.com" }, chatId, fetchImpl }), false);
  assert.equal(await sendTypingIndicator({ config: { ...config, apiUrl: "http://api.green-api.com" }, chatId, fetchImpl }), false);
  assert.equal(called, 0);
});

test("keepTyping repeats a bounded number of times", async () => {
  let called = 0;
  const sleeps = [];
  const fetchImpl = async () => { called++; return { ok: true }; };
  const sent = await keepTyping({ config, chatId, fetchImpl, sleep: async ms => { sleeps.push(ms); } });
  assert.equal(sent, 2);
  assert.equal(called, 2);
  assert.deepEqual(sleeps, [18000]);
});
