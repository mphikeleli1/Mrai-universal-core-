import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanName, parseNameAnswer, parseCallMe, isForgetNameRequest, isBareGreeting, NAME_MESSAGES
} from "../src/core/profile/name-rules.js";

test("plain names are accepted exactly as typed", () => {
  assert.deepEqual(parseNameAnswer("Sipho"), { kind: "name", name: "Sipho" });
  assert.deepEqual(parseNameAnswer("  Mary-Ann "), { kind: "name", name: "Mary-Ann" });
  assert.deepEqual(parseNameAnswer("my name is Thandi"), { kind: "name", name: "Thandi" });
  assert.deepEqual(parseNameAnswer("Nomvula Dlamini"), { kind: "name", name: "Nomvula Dlamini" });
});

test("skipping is recognised", () => {
  for (const text of ["skip", "No", "no thanks", "Not now!", "later"]) {
    assert.equal(parseNameAnswer(text).kind, "skip", text);
  }
});

test("ordinary requests are never treated as a name", () => {
  for (const text of ["KFC please", "I need a plumber", "hi", "menu", "yes", "help me", "how much is a fine?", "I want to apply for a job", "R200 airtime", "https://example.com"]) {
    assert.equal(parseNameAnswer(text).kind, "none", text);
  }
});

test("call me X updates the name; other uses of the words do not", () => {
  assert.equal(parseCallMe("call me Sipho"), "Sipho");
  assert.equal(parseCallMe("Please call me Mr Dube"), "Mr Dube");
  assert.equal(parseCallMe("call me later"), null);
  assert.equal(parseCallMe("call me tomorrow about the plumber"), null);
  assert.equal(parseCallMe("I need a plumber"), null);
});

test("forget requests are recognised", () => {
  assert.equal(isForgetNameRequest("forget my name"), true);
  assert.equal(isForgetNameRequest("Please delete my name"), true);
  assert.equal(isForgetNameRequest("what is my name"), false);
});

test("bare greetings are recognised, requests are not", () => {
  for (const text of ["Hi", "hello!", "Hey there", "Good morning", "Howzit", "hi mrai"]) {
    assert.equal(isBareGreeting(text), true, text);
  }
  for (const text of ["hi I need a plumber", "KFC please", "hello can you help with a fine"]) {
    assert.equal(isBareGreeting(text), false, text);
  }
});

test("names with digits, symbols, or too long are rejected", () => {
  assert.equal(cleanName("Sipho123"), null);
  assert.equal(cleanName("a".repeat(41)), null);
  assert.equal(cleanName("One Two Three Four"), null);
  assert.equal(cleanName(""), null);
  assert.equal(cleanName("*Sipho*"), null);
  assert.equal(cleanName("Sip_ho"), null);
});

test("messages use the saved name, in bold", () => {
  assert.equal(NAME_MESSAGES.greeting("Sipho"), "Welcome back, *Sipho*. How may I help you?");
  assert.equal(NAME_MESSAGES.nice_to_meet_you("Sipho", true),
    "Thanks, *Sipho*. Nice to meet you! I can help with the following, or anything else you need:");
  assert.equal(NAME_MESSAGES.nice_to_meet_you("Sipho"), "Thanks, *Sipho*. Nice to meet you! How may I help you?");
  assert.equal(NAME_MESSAGES.updated("Sip"), "Got it. I'll call you *Sip* from now on.");
});

test("the welcome asks for a name without demanding one", () => {
  assert.match(NAME_MESSAGES.welcome_ask, /^Welcome! I'm \*mrAI\*, your personal AI assistant\. What would you like me to call you\?/);
  assert.match(NAME_MESSAGES.welcome_ask, /skip/);
});
