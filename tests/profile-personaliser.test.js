import test from "node:test";
import assert from "node:assert/strict";
import { createProfilePersonaliser } from "../src/infrastructure/intake/profile-personaliser.js";

const record = { owner_user_id: "u1", interpretation_id: "i1" };
const NOW = "2026-12-31T17:00:00.000Z";
const info = { reply: "informational", createTask: false };

function build({ text = "hello", profile = null, sealerFails = false, repoFails = false, noRow = false } = {}) {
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
  return createProfilePersonaliser({ db, payloadSealer, profileRepository });
}

async function run(options, decision = info, extra = {}) {
  return build(options).personalise({ record, decision, reply: "MENU", now: NOW, ...extra });
}

test("brand-new user gets the normal reply plus the one-time name question", async () => {
  const out = await run({ text: "Hi" });
  assert.match(out.reply, /^MENU\n\nBy the way, what would you like me to call you\?/);
  assert.deepEqual(out.statements, [{ op: "asked" }]);
});

test("returning user with a saved name is greeted by name", async () => {
  const out = await run({ text: "Hi", profile: { preferredName: "Sipho", nameAsked: true, awaitingName: false } });
  assert.equal(out.reply, "Welcome back, Sipho. How may I help you?");
  assert.deepEqual(out.statements, []);
});

test("returning user without a saved name just gets the normal menu", async () => {
  const out = await run({ text: "Hi", profile: { preferredName: null, nameAsked: true, awaitingName: false } });
  assert.equal(out.reply, "MENU");
  assert.deepEqual(out.statements, []);
});

test("a name sent right after the question is saved", async () => {
  const out = await run({ text: "Sipho", profile: { preferredName: null, nameAsked: true, awaitingName: true } });
  assert.equal(out.reply, "Nice to meet you, Sipho.");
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
  assert.equal(updated.reply, "Got it. I'll call you Sip from now on.");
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
