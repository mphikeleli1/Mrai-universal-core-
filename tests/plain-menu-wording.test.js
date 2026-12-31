import test from "node:test";
import assert from "node:assert/strict";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { composeIntakeReply, composeMenuList } from "../src/core/intake/reply-composer.v2.js";
import { REPLY_TEMPLATES_V2 } from "../src/core/intake/reply-templates.v2.js";
import { checkPlainText } from "../src/core/messages/wording-rules.js";

const reading = (kind, extra = {}) => ({ kind, language: "en", summary: "x", capability_id: null, clarification: null, ...extra });

test("the full Hi menu follows the plain-language rules", () => {
  const menu = composeIntakeReply({ interpretation: reading("informational"), catalogue: CAPABILITY_CATALOGUE });
  assert.deepEqual({ ...checkPlainText(menu) }, { ok: true });
});

test("the menu list shown after a name follows the plain-language rules", () => {
  const list = composeMenuList(CAPABILITY_CATALOGUE).replace(/\*/g, "");
  assert.deepEqual({ ...checkPlainText(list) }, { ok: true });
});

test("the menu no longer uses the words intake or configured", () => {
  const menu = composeIntakeReply({ interpretation: reading("informational"), catalogue: CAPABILITY_CATALOGUE });
  assert.doesNotMatch(menu, /\bintake\b|\bconfigured\b/i);
  assert.match(menu, /CV and job applications \u2014 I can start this/);
  assert.match(menu, /Not set up yet:/);
});

test("fixed templates follow the plain-language rules", () => {
  for (const [name, text] of Object.entries(REPLY_TEMPLATES_V2)) {
    const sample = text.replace("{{capability_label}}", "Sample service");
    assert.equal(checkPlainText(sample).ok, true, name);
  }
});

test("not-set-up and coming-soon replies follow the plain-language rules", () => {
  const email = composeIntakeReply({ interpretation: reading("propose", { capability_id: "email_assistant" }), catalogue: CAPABILITY_CATALOGUE });
  assert.equal(email, "Email assistant is not set up yet, so I can't use or start it.");
  assert.equal(checkPlainText(email).ok, true);
  const soon = composeIntakeReply({ interpretation: reading("propose", { capability_id: "nsfas" }), catalogue: CAPABILITY_CATALOGUE });
  assert.equal(checkPlainText(soon).ok, true);
});

test("the sentence check treats each line of a list as its own sentence", () => {
  const longList = Array.from({ length: 30 }, (_, i) => "\u2022 Item " + i).join("\n");
  assert.equal(checkPlainText(longList).ok, true);
  assert.equal(checkPlainText("x ".repeat(25).trim()).reason, "LONG_SENTENCE");
});
