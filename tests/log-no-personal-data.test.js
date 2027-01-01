import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));
const CALL = /console\.(?:log|info|warn|error|debug)\(/g;
const STRING = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;
const LENGTH_ONLY = /\b[A-Za-z_][\w.]*\.length\b/g;
const FORBIDDEN = /\b(?:text|body|plaintext|payload|chatId|senderChatId|preferredName|phone|msisdn|reply|content|sender)\b|\.message\b/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = `${dir}/${name}`;
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith(".js")) out.push(full);
  }
  return out;
}

function callArguments(source, start) {
  let depth = 1;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i);
    }
  }
  return source.slice(start);
}

// A length on its own (for example a bucketed size) reveals no content, so it is allowed.
// The value itself, or any part of it, is not.
export function unsafeLogCalls(source) {
  const problems = [];
  for (const match of source.matchAll(CALL)) {
    const args = callArguments(source, match.index + match[0].length);
    const code = args.replace(STRING, "\"\"").replace(LENGTH_ONLY, "0");
    if (args.includes("`") || FORBIDDEN.test(code)) problems.push(args.slice(0, 60));
  }
  return problems;
}

test("no log call under src names message text, names, phone numbers or chat ids", () => {
  const found = [];
  for (const file of walk(srcDir)) {
    for (const problem of unsafeLogCalls(readFileSync(file, "utf8"))) {
      found.push(`${file.slice(srcDir.length)}: ${problem}`);
    }
  }
  assert.deepEqual(found, []);
});

test("the scanner accepts fixed codes and rejects personal values", () => {
  assert.deepEqual(unsafeLogCalls('console.warn("SETTLE_STALE");'), []);
  assert.deepEqual(unsafeLogCalls('console.info("INGRESS_NOT_ALLOWLISTED count=1 sender_shape=" + result.senderShape);'), []);
  assert.deepEqual(unsafeLogCalls('console.warn("X len_bucket=" + lengthBucket(text.length));'), []);
  assert.equal(unsafeLogCalls('console.log("X", message.text);').length, 1);
  assert.equal(unsafeLogCalls('console.warn("X" + text);').length, 1);
  assert.equal(unsafeLogCalls('console.warn("X" + text.slice(0, 5));').length, 1);
  assert.equal(unsafeLogCalls('console.warn("X" + error.message);').length, 1);
  assert.equal(unsafeLogCalls('console.info(`hi ${name}`);').length, 1);
  assert.equal(unsafeLogCalls('console.info("a(" + chatId);').length, 1);
});
