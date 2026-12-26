import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

async function files(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await files(path));
    else if (entry.name.endsWith(".js")) out.push(path);
  }
  return out;
}

const FORBIDDEN = [
  [/from\s+["']node:/, "Node built-in import"],
  [/from\s+["'](?!\.{1,2}\/)/, "package import"],
  [/\bDate\.now\s*\(/, "system clock (Date.now)"],
  [/\bnew\s+Date\s*\(\s*\)/, "system clock (new Date())"],
  [/\brandomUUID\b|\bMath\.random\b|\bgetRandomValues\b/, "random id/number generation"],
  [/\bprocess\./, "process/environment access"],
  [/\bfetch\s*\(/, "network access"],
  [/\.prepare\s*\(|\.batch\s*\(/, "direct database access"],
  [/\.\.\/(?:\.\.\/)*infrastructure\//, "import of infrastructure"]
];

test("Core stays pure: no I/O, clock, randomness, environment or infrastructure imports", async () => {
  const dir = new URL("../src/core/", import.meta.url).pathname;
  const violations = [];
  for (const file of await files(dir)) {
    const source = (await readFile(file, "utf8")).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const [pattern, label] of FORBIDDEN) if (pattern.test(source)) violations.push(`${file.replace(dir, "src/core/")}: ${label}`);
  }
  assert.deepEqual(violations, []);
});
