import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as catalogue from "../src/core/messages/message-catalogue.js";
import { REPLY_TEMPLATES_V1 } from "../src/core/intake/reply-templates.v1.js";
import { REPLY_TEMPLATES_V2 } from "../src/core/intake/reply-templates.v2.js";
import { NAME_MESSAGES } from "../src/core/profile/name-rules.js";

const OTHER_FILES = [
  "../src/core/intake/reply-composer.v2.js",
  "../src/core/intake/reply-templates.v1.js",
  "../src/core/intake/reply-templates.v2.js",
  "../src/core/profile/name-rules.js",
  "../src/infrastructure/intake/profile-personaliser.js",
  "../src/infrastructure/intake/handler.js",
  "../src/infrastructure/channel/outbox-drainer.js"
];

function catalogueSentences() {
  const found = [];
  for (const group of Object.values(catalogue)) {
    if (!group || typeof group !== "object") continue;
    for (const value of Object.values(group)) {
      const text = typeof value === "function" ? value("Xyz") : value;
      if (typeof text === "string" && text.length >= 12) found.push(text);
    }
  }
  return found;
}

test("the catalogue holds the reply templates and name messages themselves", () => {
  assert.equal(REPLY_TEMPLATES_V1, catalogue.TEMPLATE_MESSAGES_V1);
  assert.equal(REPLY_TEMPLATES_V2, catalogue.TEMPLATE_MESSAGES_V2);
  assert.equal(NAME_MESSAGES, catalogue.NAME_TEXT);
});

test("the catalogue has real wording to protect", () => {
  assert.ok(catalogueSentences().length > 30);
});

test("no other source file repeats wording from the catalogue", () => {
  const sentences = catalogueSentences();
  for (const path of OTHER_FILES) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    for (const sentence of sentences) {
      assert.equal(source.includes(sentence), false, path + " repeats catalogue wording");
    }
  }
});

test("the catalogue wording is word-for-word what users saw before", () => {
  assert.equal(REPLY_TEMPLATES_V1.emergency,
    "If you or someone else is in danger, call 10111 (police), 10177 (ambulance and fire) or 112 from a mobile phone.");
  assert.equal(NAME_MESSAGES.forgotten, "Done. I've forgotten your name.");
  assert.equal(catalogue.COMPOSER_MESSAGES.recorded("X"), "I've recorded your request for X.");
  assert.equal(catalogue.COMPOSER_MESSAGES.not_set_up("X"), "X is not set up yet, so I can't use or start it.");
  assert.equal(catalogue.COMPOSER_MESSAGES.earlier_request, "your earlier request");
});
