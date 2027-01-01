import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { composeMenuList } from "../src/core/intake/reply-composer.v2.js";
import { NAME_MESSAGES } from "../src/core/profile/name-rules.js";
import { REPLY_TEMPLATES_V1 } from "../src/core/intake/reply-templates.v1.js";
import { checkPlainText } from "../src/core/messages/wording-rules.js";

const LONGEST_NAME = "Abcdefghij Klmnopqrs Tuvwxyzab";

test("every fixed name message follows the plain-language rules", () => {
  for (const [key, value] of Object.entries(NAME_MESSAGES)) {
    const text = typeof value === "function" ? value(LONGEST_NAME, true) : value;
    assert.equal(checkPlainText(text).ok, true, key);
  }
  assert.equal(checkPlainText(NAME_MESSAGES.nice_to_meet_you(LONGEST_NAME, false)).ok, true);
});

test("the greeting and the name follow-up with the full menu follow the plain-language rules", () => {
  const menu = composeMenuList(CAPABILITY_CATALOGUE);
  assert.ok(menu.length > 0);
  assert.equal(checkPlainText(NAME_MESSAGES.greeting(LONGEST_NAME) + "\n\n" + menu).ok, true);
  assert.equal(checkPlainText(NAME_MESSAGES.nice_to_meet_you(LONGEST_NAME, true) + "\n\n" + menu).ok, true);
});

test("the one-time name question added after a reply follows the plain-language rules", () => {
  const menu = composeMenuList(CAPABILITY_CATALOGUE);
  assert.equal(checkPlainText(menu + "\n\n" + NAME_MESSAGES.ask).ok, true);
});

test("the emergency message is the only fixed reply allowed to break the sentence limit", () => {
  assert.equal(checkPlainText(REPLY_TEMPLATES_V1.emergency).reason, "LONG_SENTENCE");
  for (const [name, text] of Object.entries(REPLY_TEMPLATES_V1)) {
    if (name !== "emergency") assert.equal(checkPlainText(text.replace("{{capability_label}}", "Sample service")).ok, true, name);
  }
});

test("the intake handler logs a replaced reply with a fixed line and never the reply text", async () => {
  const source = await readFile(new URL("../src/infrastructure/intake/handler.js", import.meta.url), "utf8");
  assert.match(source, /console\.warn\("INTAKE_REPLY_REPLACED"\)/);
  assert.doesNotMatch(source, /console\.(?:warn|info|log|error)\([^)]*\breply\b/);
});
