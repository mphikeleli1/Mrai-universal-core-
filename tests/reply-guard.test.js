import test from "node:test";
import assert from "node:assert/strict";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { createCapabilityCatalogue } from "../src/core/capabilities/registry.js";
import { composeIntakeReply } from "../src/core/intake/reply-composer.v2.js";
import { REPLY_TEMPLATES_V1 } from "../src/core/intake/reply-templates.v1.js";
import { MESSAGES } from "../src/core/messages/message-catalogue.js";
import { checkPlainText } from "../src/core/messages/wording-rules.js";

const reading = (kind, extra = {}) => ({ kind, language: "en", summary: "x", capability_id: null, clarification: null, ...extra });

test("every catalogue entry gives a plain informational reply that is not the fallback", () => {
  for (const entry of CAPABILITY_CATALOGUE.list()) {
    const reply = composeIntakeReply({ interpretation: reading("informational", { capability_id: entry.id }), catalogue: CAPABILITY_CATALOGUE });
    assert.equal(checkPlainText(reply).ok, true, entry.id);
    assert.notEqual(reply, MESSAGES.reply_fallback, entry.id);
  }
});

test("every catalogue entry gives a plain proposal reply that is not the fallback", () => {
  for (const entry of CAPABILITY_CATALOGUE.list()) {
    const reply = composeIntakeReply({ interpretation: reading("propose", { capability_id: entry.id }), catalogue: CAPABILITY_CATALOGUE });
    assert.equal(checkPlainText(reply).ok, true, entry.id);
    assert.notEqual(reply, MESSAGES.reply_fallback, entry.id);
  }
});

test("fixed reply templates other than the emergency message follow the plain-language rules", () => {
  for (const [name, text] of Object.entries(REPLY_TEMPLATES_V1)) {
    if (name === "emergency") continue;
    assert.equal(checkPlainText(text.replace("{{capability_label}}", "Sample service")).ok, true, name);
  }
});

test("the safe fallback reply is itself plain", () => {
  assert.equal(checkPlainText(MESSAGES.reply_fallback).ok, true);
});

test("a composed reply with hard wording is replaced by the safe fallback and never leaks the original", () => {
  const catalogue = createCapabilityCatalogue([
    { id: "fixture_os", kind: "os", label: "Fixture OS", status: "coming_soon", jurisdictions: ["ZA"], hint: "Fixture.", description: { en: "Fixture." } },
    { id: "hard_service", kind: "destination", serves: ["fixture_os"], label: "Hard service", status: "available", jurisdictions: ["ZA"], hint: "Hard service.",
      description: { en: "Please provide the requisite documentation for PRIVATE-DETAIL." } }
  ]);
  const reply = composeIntakeReply({ interpretation: reading("informational", { capability_id: "hard_service" }), catalogue });
  assert.equal(reply, MESSAGES.reply_fallback);
  assert.equal(reply.includes("PRIVATE-DETAIL"), false);
});

test("a composed reply with one over-long sentence is replaced by the safe fallback", () => {
  const catalogue = createCapabilityCatalogue([
    { id: "fixture_os", kind: "os", label: "Fixture OS", status: "coming_soon", jurisdictions: ["ZA"], hint: "Fixture.", description: { en: "Fixture." } },
    { id: "long_service", kind: "destination", serves: ["fixture_os"], label: "Long service", status: "available", jurisdictions: ["ZA"], hint: "Long service.",
      description: { en: "x ".repeat(30).trim() + "." } }
  ]);
  assert.equal(composeIntakeReply({ interpretation: reading("informational", { capability_id: "long_service" }), catalogue }), MESSAGES.reply_fallback);
});

test("the emergency message is unchanged and is never rewritten by the reply guard", () => {
  assert.equal(REPLY_TEMPLATES_V1.emergency,
    "If you or someone else is in danger, call 10111 (police), 10177 (ambulance and fire) or 112 from a mobile phone.");
});
