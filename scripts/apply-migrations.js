import { createHash } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

if (process.env.APP_ENV === "production" || process.env.NODE_ENV === "production") {
  throw new Error("Local migration runner is disabled in production");
}

const databasePath = resolve(process.argv[2] ?? ".local/mrai.sqlite");
const migrationsPath = new URL("../migrations/", import.meta.url);
const names = (await readdir(migrationsPath)).filter((name) => name.endsWith(".sql")).sort();

if (names.length === 0) throw new Error("No SQL migrations found");
await mkdir(dirname(databasePath), { recursive: true });

const db = new DatabaseSync(databasePath);
try {
  // Set this before any schema access so concurrent local runners wait for the
  // writer holding SQLite's lock instead of failing immediately with SQLITE_BUSY.
  db.exec("PRAGMA busy_timeout = 10000");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`CREATE TABLE IF NOT EXISTS mrai_schema_migrations (
    migration_name TEXT PRIMARY KEY,
    checksum_sha256 TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const appliedNames = db.prepare("SELECT migration_name FROM mrai_schema_migrations").all()
    .map((row) => row.migration_name);
  for (const appliedName of appliedNames) {
    if (!names.includes(appliedName)) {
      throw new Error(`Applied migration file is missing: ${appliedName}`);
    }
  }

  for (const name of names) {
    if (!/^\\d{4}_[a-z0-9_]+\\.sql$/.test(name)) {
      throw new Error(`Invalid migration filename: ${name}`);
    }
    const sql = await readFile(new URL(name, migrationsPath), "utf8");
    if (!sql.trim()) throw new Error(`Migration is empty: ${name}`);
    const checksum = createHash("sha256").update(sql).digest("hex");

    // Acquire the write lock before checking whether this migration was
    // applied. A competing runner may have completed it while we waited.
    db.exec("BEGIN IMMEDIATE");
    try {
      const existing = db.prepare(
        "SELECT checksum_sha256 FROM mrai_schema_migrations WHERE migration_name = ?"
      ).get(name);

      if (existing) {
        if (existing.checksum_sha256 !== checksum) {
          throw new Error(`Applied migration was modified: ${name}`);
        }
        db.exec("COMMIT");
        continue;
      }

      db.exec(sql);
      db.prepare(
        "INSERT INTO mrai_schema_migrations (migration_name, checksum_sha256, applied_at) VALUES (?, ?, ?)"
      ).run(name, checksum, new Date().toISOString());
      db.exec("COMMIT");
      process.stdout.write(`Applied ${name}\n`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const violations = db.prepare("PRAGMA foreign_key_check").all();
  if (violations.length > 0) throw new Error("Foreign-key integrity check failed");
  process.stdout.write("Local database migrations are current.\n");
} finally {
  db.close();
}
