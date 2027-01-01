import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const path = rel => fileURLToPath(new URL(rel, root));

export function tablesCreatedBy(sql) {
  const names = new Set();
  for (const match of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)/gi)) {
    names.add(match[1]);
  }
  return names;
}

test("every table created by a migration has an entry in the privacy data map", () => {
  const map = readFileSync(path("docs/PRIVACY_DATA_MAP.md"), "utf8");
  const dir = path("migrations");
  const files = readdirSync(dir).filter(name => name.endsWith(".sql")).sort();
  assert.ok(files.length > 0);
  const missing = [];
  for (const file of files) {
    for (const table of tablesCreatedBy(readFileSync(`${dir}/${file}`, "utf8"))) {
      if (table.endsWith("_v1")) continue;
      if (!map.includes("`" + table + "`")) missing.push(`${file}: ${table}`);
    }
  }
  assert.deepEqual(missing, [], "Add these tables to docs/PRIVACY_DATA_MAP.md");
});

test("the table scanner finds plain and IF NOT EXISTS tables", () => {
  const found = tablesCreatedBy("CREATE TABLE a_b (x);\ncreate table if not exists c_d (y);");
  assert.deepEqual([...found].sort(), ["a_b", "c_d"]);
});
