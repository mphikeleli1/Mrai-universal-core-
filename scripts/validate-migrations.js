import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = new URL("../migrations/", import.meta.url);
const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
const seen = new Set();

if (names.length === 0) {
  throw new Error("No SQL migrations found");
}

for (const name of names) {
  if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) {
    throw new Error(`Invalid migration filename: ${name}`);
  }
  const sequence = name.slice(0, 4);
  if (seen.has(sequence)) throw new Error(`Duplicate migration sequence: ${sequence}`);
  seen.add(sequence);

  const sql = await readFile(join(directory.pathname, name), "utf8");
  if (!sql.trim()) throw new Error(`Migration is empty: ${name}`);
  if (/\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE)\b/i.test(sql)) {
    throw new Error(`Destructive SQL requires explicit review: ${name}`);
  }
}

process.stdout.write(`Validated ${names.length} migration file(s).\n`);
