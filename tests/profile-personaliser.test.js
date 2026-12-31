import test from "node:test";
import assert from "node:assert/strict";
import { createProfilePersonaliser } from "../src/infrastructure/intake/profile-personaliser.js";

const record = { owner_user_id: "u1", interpretation_id: "i1" };
const NOW = "2026-12-31T17:00:00.000Z";
const info = { reply: "informational", createTask: false };
const REGISTRY = [{ id: "fines", label: "Traffic fines", kind: "os", status: "available" }];

function build({ text = "hello", profile = null, sealerFails = false, repoFails = false, noRow = false, registry = REGISTRY } = {}) {
  const row = { payload_id: "p", owner_user_id: "u1", purpose: "whatsapp-inbound", key_id: "k",
    algorithm: "a", nonce_b64: "n", ciphertext_b64: "c", auth_tag_b64: "t" };
  const db = { prepare: () => ({ bind: () => ({ first: async () => (noRow ? null : row) }) }) };
  const payloadSealer = { open: async () => {
    if (sealerFails) throw new Error("boom");
    return JSON.stringify({ type: "text", text });
  } };
  const profileRepository = {
    get: async () => { if (repoFails) throw new Error("no table"); return profile; },
    prepareMarkAsked: () => ({ op: "asked" }),
    prepareSetName: (id, name) => ({ op: "name", name }),
    prepareClearAwaiting: () => ({ op: "clear" }),
    prepareForgetName: () => ({ op: "forget" })
  };
  return createProfilePersonaliser({ db, payloadSealer, profileRepository, capabilityRegistry: registry });
}

async function run(options, decision = info, extra = {}) {
  return build(options).personalise({ record, decision, reply: "MENU", now: NOW, ...extra });
}

test("a brand-new user who says hello gets the welcome and the name question", async () => {
  const out = await run({ text: "Hi" });
  assert.equal(out.reply, "Welcome! I'm *mrAI*, your personal AI assistant. What would you like me to call you? You can skip this if you prefer.");
  assert.deepEqual(out.statements, [{ op: "asked" }]);
});

test("a brand-new user with a real request is helped first, then asked", async () => {
  const out = await run({ text: "what can you do" });
  assert.match(out.reply, /^MENU\n\nBy the way, what would you like me to call you\?/);
  assert.deepEqual(out.statements, [{ op: "asked" }]);
});

test("returning user with a saved name is greeted by name and shown what mrAI can do", async () => {
  const out = await run({ text: "Hi", profile: { preferredName: "Sipho", nameAsked: true, awaitingName: false } });
  assert.equal(out.reply, "Welcome back, *Sipho*. How may I help you?\n\n" +
    "*Available:*\n\u2022 Traffic fines\n\u2026and other government services.");
  assert.deepEqual(out.statements, []);
});

test("if the list is unavailable the named greeting still works", async () => {
  const out = await run({ text: "Hi", registry: [], profile: { preferredName: "Sipho", nameAsked: true, awaitingName: false } });
  assert.equal(out.reply, "Welcome back, *Sipho*. How may I help you?");
  assert.deepEqual(out.statements, []);
});

test("returning user without a saved name just gets the normal menu", async () => {
  const out = await run({ text: "Hi", profile: { preferredName: null, nameAsked: true, awaitingName: false } });
  assert.equal(out.reply, "MENU");
  assert.deepEqual(out.statements, []);
});

test("a name sent right after the question is saved, thanked, and followed by the menu list", async () => {
  const out = await run({ text: "Sipho", profile: { preferredName: null, nameAsked: true, awaitingName: true } });
  assert.equal(out.reply, "Thanks, *Sipho*. Nice to meet you! I can help with the following, or anything else you need:\n\n" +
    "*Available:*\n\u2022 Traffic fines\n\u2026and other government services.");
  assert.deepEqual(out.statements, [{ op: "name", name: "Sipho" }]);
});

test("if the menu list is unavailable the name is still saved and thanked", async () => {
  const out = await run({ text: "Sipho", registry: [], profile: { preferredName: null, nameAsked: true, awaitingName: true } });
  assert.equal(out.reply, "Thanks, *Sipho*. Nice to meet you! How may I help you?");
  assert.deepEqual(out.statements, [{ op: "name", name: "Sipho" }]);
});

test("skipping is polite and stops the waiting", async () => {
  const out = await run({ text: "skip", profile: { preferredName: null, nameAsked: true, awaitingName: true } });
  assert.equal(out.reply, "No problem. How may I help you?");
  assert.deepEqual(out.statements, [{ op: "clear" }]);
});

test("an ordinary request after the question is answered normally and ends the waiting", async () => {
  const out = await run({ text: "KFC please", profile: { preferredName: null, nameAsked: true, awaitingName: true } });
  assert.equal(out.reply, "MENU");
  assert.deepEqual(out.statements, [{ op: "clear" }]);
});

test("a message that creates a task is never taken as a name", async () => {
  const out = await run({ text: "Sipho", profile: { preferredName: null, nameAsked: true, awaitingName: true } },
    { reply: "recorded", createTask: true });
  assert.equal(out.reply, "MENU");
  assert.deepEqual(out.statements, [{ op: "clear" }]);
});

test("call me X and forget my name work for any user", async () => {
  const saved = { preferredName: "Sipho", nameAsked: true, awaitingName: false };
  const updated = await run({ text: "call me Sip", profile: saved });
  assert.equal(updated.reply, "Got it. I'll call you *Sip* from now on.");
  assert.deepEqual(updated.statements, [{ op: "name", name: "Sip" }]);
  const forgotten = await run({ text: "forget my name", profile: saved });
  assert.equal(forgotten.reply, "Done. I've forgotten your name.");
  assert.deepEqual(forgotten.statements, [{ op: "forget" }]);
});

test("call me X inside a real task is left alone", async () => {
  const out = await run({ text: "call me Sipho", profile: null }, { reply: "recorded", createTask: true });
  assert.equal(out.reply.startsWith("MENU"), true);
  assert.equal(out.statements.some(item => item.op === "name"), false);
});

test("no question on clarifications, refusals or emergencies", async () => {
  assert.equal((await run({ text: "x" }, { reply: "clarification", createTask: true })).reply, "MENU");
  assert.equal((await run({ text: "x" }, { reply: "refuse", createTask: false })).reply, "MENU");
  assert.equal((await run({ text: "x" }, info, { emergency: true })).reply, "MENU");
});

test("any profile problem falls back to the normal reply", async () => {
  for (const options of [{ repoFails: true }, { sealerFails: true }, { noRow: true }]) {
    const out = await run(options);
    assert.equal(out.reply, "MENU");
    assert.deepEqual(out.statements, []);
  }
});
