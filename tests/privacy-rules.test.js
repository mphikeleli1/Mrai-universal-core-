import test from "node:test";
import assert from "node:assert/strict";
import {
  isDeleteDataRequest, isSeeDataRequest, parseDeleteCode, codeBinding, formatDaySast,
  CODE_MINUTES, CODE_LENGTH
} from "../src/core/privacy/privacy-rules.js";
import { PRIVACY_TEXT } from "../src/core/messages/message-catalogue.js";
import { checkPlainText } from "../src/core/messages/wording-rules.js";
import { isForgetNameRequest } from "../src/core/profile/name-rules.js";

test("plain ways of asking to delete everything are recognised", () => {
  for (const text of ["delete my data", "Please delete all my data", "erase my personal information", "Delete everything",
    "delete my account", "I want my data deleted", "remove all my messages", "wipe my chats", "delete my info please"]) {
    assert.equal(isDeleteDataRequest(text), true, text);
  }
});

test("deleting a name, greetings and other requests are not a request to delete data", () => {
  for (const text of ["forget my name", "delete my name", "Hi", "I need a plumber", "delete", "call me Sipho",
    "remove the stain from my shirt", "delete 482913"]) {
    assert.equal(isDeleteDataRequest(text), false, text);
  }
  assert.equal(isForgetNameRequest("forget my name"), true);
  assert.equal(isDeleteDataRequest("x".repeat(300) + " delete my data"), false);
});

test("plain ways of asking what is kept are recognised", () => {
  for (const text of ["what do you keep about me", "What data do you have on me?", "what do you know about me",
    "show me my data", "what information do you store about me", "send my information"]) {
    assert.equal(isSeeDataRequest(text), true, text);
  }
  for (const text of ["what is the weather", "what do you do", "Hi", "show me the menu"]) {
    assert.equal(isSeeDataRequest(text), false, text);
  }
});

test("only the exact word and six digits count as the code", () => {
  assert.equal(CODE_LENGTH, 6);
  assert.equal(parseDeleteCode("DELETE 482913"), "482913");
  assert.equal(parseDeleteCode("  delete 482913. "), "482913");
  for (const text of ["yes", "ok", "delete 48291", "delete 4829133", "482913", "delete my data", "DELETE 48 2913"]) {
    assert.equal(parseDeleteCode(text), null, text);
  }
});

test("a code is bound to the person, the scope and the expiry", () => {
  const base = { confirmationId: "c", subjectUserId: "u", expiresAt: "t", code: "123456" };
  assert.equal(codeBinding(base), JSON.stringify(["c", "u", "all_content", "t", "123456"]));
  for (const change of [{ confirmationId: "d" }, { subjectUserId: "v" }, { expiresAt: "s" }, { code: "654321" }]) {
    assert.notEqual(codeBinding({ ...base, ...change }), codeBinding(base));
  }
});

test("dates are shown in South African time", () => {
  assert.equal(formatDaySast("2026-12-26T08:00:00.000Z"), "26 December 2026");
  assert.equal(formatDaySast("2026-12-31T23:30:00.000Z"), "1 January 2027");
  assert.equal(formatDaySast("not a date"), null);
});

test("every privacy message is plain and short, and shows the right facts", () => {
  const messages = [
    PRIVACY_TEXT.see({ name: "Sipho", messages: 14, replies: 14, since: "26 December 2026" }),
    PRIVACY_TEXT.see({ name: null, messages: 1, replies: 1, since: null }),
    PRIVACY_TEXT.see({ name: null, messages: 0, replies: 0 }),
    PRIVACY_TEXT.see("Xyz"),
    PRIVACY_TEXT.delete_ask({ code: "482913", minutes: CODE_MINUTES }),
    PRIVACY_TEXT.delete_wrong({ left: 2 }), PRIVACY_TEXT.delete_wrong({ left: 1 }),
    PRIVACY_TEXT.delete_cancelled, PRIVACY_TEXT.delete_expired, PRIVACY_TEXT.delete_no_request,
    PRIVACY_TEXT.delete_farewell, PRIVACY_TEXT.delete_running
  ];
  for (const text of messages) assert.deepEqual({ ...checkPlainText(text) }, { ok: true }, text);
  const see = PRIVACY_TEXT.see({ name: "Sipho", messages: 14, replies: 14, since: "26 December 2026" });
  assert.match(see, /Your saved name: \*Sipho\*/);
  assert.match(see, /14 messages from you and 14 replies from me, since 26 December 2026/);
  assert.match(PRIVACY_TEXT.see({ name: null, messages: 1, replies: 1 }), /1 message from you and 1 reply from me\./);
  const ask = PRIVACY_TEXT.delete_ask({ code: "482913", minutes: CODE_MINUTES });
  assert.match(ask, /reply with: DELETE 482913\n/);
  assert.match(ask, /works for 10 minutes/);
  assert.match(ask, /up to 30 days/);
  assert.match(PRIVACY_TEXT.delete_wrong({ left: 1 }), /1 try left/);
});
