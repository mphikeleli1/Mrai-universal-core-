import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

test("new Core keeps the immutable foundation and includes Jobs candidate foundation without rewriting immutable migrations", async () => {
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  assert.deepEqual(names, ["0001_core_foundation.sql", "0002_channel_ingress.sql", "0003_interpretation.sql", "0004_intake.sql", "0005_usage_metering.sql", "0006_interpretation_runner_diagnostics.sql", "0007_interpretation_handling_reply_kinds.sql", "0008_interpretation_attempt_diagnostics.sql", "0009_user_profile.sql", "0010_erasure.sql", "0011_erasure_confirmations.sql", "0012_jobs_candidate_foundation.sql", "0013_jobs_inbound_route_binding.sql", "0014_jobs_cv_intake_and_retention.sql"]);
  const expected = {
    "0001_core_foundation.sql": "ac4af964b0a505e4f79aaeff8657918ad2bc7f2c",
    "0002_channel_ingress.sql": "dbaff559a950e908768249fe1cc74b26aa231b93",
    "0003_interpretation.sql": "b3652d72873f3d8bcf8ab88ec612d16b30ada28d",
    "0004_intake.sql": "4a44a8881f012046e764470c1849de6adc53961b",
    "0013_jobs_inbound_route_binding.sql": "f2372622b72fd683f64a5ba24b68d9664aa1b399",
    "0014_jobs_cv_intake_and_retention.sql": process.env.MRAI_0014_SHA1 ?? "0000000000000000000000000000000000000000"
  };
  for (const [name, sha] of Object.entries(expected)) {
    const content = await readFile(new URL(name, directory));
    const header = Buffer.from("blob " + content.length + "\0");
    const actual = createHash("sha1").update(header).update(content).digest("hex");
    assert.equal(actual, sha, name + " must remain byte-for-byte unchanged");
  }
  const sql = await readFile(new URL(names[0], directory), "utf8");
  const channelSql = await readFile(new URL(names[1], directory), "utf8");
  const intakeSql = await readFile(new URL("0004_intake.sql", directory), "utf8");
  const diagnosticsSql = await readFile(new URL("0006_interpretation_runner_diagnostics.sql", directory), "utf8");
  const interpretationSql = await readFile(new URL(names[2], directory), "utf8");
  const replyKindsSql = await readFile(new URL("0007_interpretation_handling_reply_kinds.sql", directory), "utf8");
  const attemptDiagnosticsSql = await readFile(new URL("0008_interpretation_attempt_diagnostics.sql", directory), "utf8");
  const profileSql = await readFile(new URL("0009_user_profile.sql", directory), "utf8");
  const erasureSql = await readFile(new URL("0010_erasure.sql", directory), "utf8");
  const confirmationsSql = await readFile(new URL("0011_erasure_confirmations.sql", directory), "utf8");
  const jobsSql = await readFile(new URL("0012_jobs_candidate_foundation.sql", directory), "utf8");
  const routeBindingSql = await readFile(new URL("0013_jobs_inbound_route_binding.sql", directory), "utf8");
  assert.equal(routeBindingSql.replace(/^--.*\r?\n/gm, "").trim(), "ALTER TABLE inbound_events ADD COLUMN route_id TEXT;");
  const jobsIntakeSql = await readFile(new URL("0014_jobs_cv_intake_and_retention.sql", directory), "utf8");
  assert.match(jobsIntakeSql, /CREATE TABLE jobs_cv_intakes/);
  assert.match(jobsIntakeSql, /jobs_cv_intakes_one_active/);
  assert.match(jobsIntakeSql, /jobs_payloads_intake_required/);
  assert.match(jobsIntakeSql, /DROP TRIGGER jobs_payloads_controlled_update/);
  assert.match(jobsIntakeSql, /CREATE TABLE jobs_payload_expiry_events/);
  assert.match(interpretationSql,/CREATE TABLE interpretation_jobs/);
  assert.match(interpretationSql,/generation INTEGER NOT NULL DEFAULT 0/);
  assert.match(interpretationSql,/current_reservation_id TEXT/);
  assert.match(interpretationSql,/CREATE TRIGGER interpretation_attempts_no_update/);
  assert.match(interpretationSql,/CREATE TRIGGER interpretations_no_delete/);
  assert.match(sql,/CREATE UNIQUE INDEX idx_core_task_events_transition/);
  assert.match(channelSql,/CREATE TABLE inbound_events/);
  assert.match(intakeSql,/CREATE TABLE interpretation_handling/);
  assert.match(intakeSql,/CREATE TABLE intake_abort/);
  assert.match(intakeSql,/CREATE UNIQUE INDEX idx_one_open_clarifying_task_per_owner/);
  assert.match(intakeSql,/ON core_tasks\(owner_user_id\) WHERE lifecycle_status=\x27CLARIFYING\x27/);
  assert.match(diagnosticsSql,/CREATE TABLE IF NOT EXISTS interpretation_runner_daily/);
  assert.match(diagnosticsSql,/CREATE INDEX IF NOT EXISTS idx_interpretation_runner_daily_day/);
  assert.doesNotMatch(diagnosticsSql,/CREATE TABLE interpretation_runner_daily\s*\(/);
  assert.doesNotMatch(diagnosticsSql,/CREATE INDEX idx_interpretation_runner_daily_day\s/);
  assert.doesNotMatch(diagnosticsSql,/\b(user_id|owner_user_id|phone_number|message_body|job_id)\b/i);
  assert.match(replyKindsSql,/ALTER TABLE interpretation_handling RENAME TO interpretation_handling_v1/);
  assert.match(replyKindsSql,/INSERT INTO interpretation_handling[\s\S]*FROM interpretation_handling_v1/);
  assert.match(replyKindsSql,/DROP TABLE interpretation_handling_v1/);
  assert.match(replyKindsSql,/coming_soon/);
  assert.match(replyKindsSql,/unconfigured/);
  assert.match(replyKindsSql,/CREATE INDEX idx_interpretation_handling_owner_time/);
  assert.match(replyKindsSql,/CREATE TRIGGER interpretation_handling_no_update/);
  assert.match(replyKindsSql,/CREATE TRIGGER interpretation_handling_no_delete/);
  assert.match(attemptDiagnosticsSql,/ALTER TABLE interpretation_attempts ADD COLUMN invalid_class/);
  assert.match(attemptDiagnosticsSql,/ALTER TABLE interpretation_attempts ADD COLUMN invalid_detail/);
  assert.match(attemptDiagnosticsSql,/ALTER TABLE interpretation_attempts ADD COLUMN invalid_sub/);
  assert.match(attemptDiagnosticsSql,/ALTER TABLE interpretation_attempts ADD COLUMN duration_ms INTEGER/);
  assert.doesNotMatch(attemptDiagnosticsSql,/DROP TABLE|UPDATE interpretation_attempts|DELETE FROM interpretation_attempts/i);
  assert.match(profileSql,/CREATE TABLE user_profile/);
  assert.doesNotMatch(profileSql,/DROP TABLE|ALTER TABLE|DELETE FROM/i);
  assert.match(erasureSql,/ALTER TABLE protected_payloads ADD COLUMN erased_at TEXT/);
  assert.match(erasureSql,/DROP TRIGGER protected_payloads_no_update/);
  assert.match(erasureSql,/CREATE TRIGGER protected_payloads_erase_only BEFORE UPDATE ON protected_payloads/);
  assert.doesNotMatch(erasureSql,/DROP TRIGGER protected_payloads_no_delete/);
  assert.doesNotMatch(erasureSql,/DROP TABLE|DELETE FROM/i);
  assert.match(confirmationsSql,/CREATE TABLE erasure_confirmations/);
  assert.match(confirmationsSql,/CREATE UNIQUE INDEX idx_one_live_erasure_confirmation/);
  assert.match(confirmationsSql,/CREATE TRIGGER erasure_confirmations_no_delete BEFORE DELETE ON erasure_confirmations/);
  assert.doesNotMatch(confirmationsSql,/DROP |ALTER TABLE|DELETE FROM|UPDATE /i);
  assert.doesNotMatch(confirmationsSql,/\b(message_body|phone_number|preferred_name|plaintext)\b/i);
});

test("local Wrangler configuration cannot target a remote or disable enforcement", async () => {
  const config=JSON.parse(await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.equal(config.d1_databases.length,1);
  assert.equal(config.d1_databases[0].binding,"DB");
  assert.equal(config.d1_databases[0].database_id,"00000000-0000-0000-0000-000000000001");
  assert.equal(config.d1_databases[0].migrations_dir,"migrations");
  assert.equal(config.env,undefined);
  assert.doesNotMatch(await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"),/USAGE_ENFORCEMENT\s*[:=]\s*["']off["']/);
});


test("every reply emitted by decideIntakeReply is accepted by the interpretation_handling schema",async()=>{
  const policy=await readFile(new URL("../src/core/intake/reply-policy.js",import.meta.url),"utf8");
  const migration=await readFile(new URL("../migrations/0007_interpretation_handling_reply_kinds.sql",import.meta.url),"utf8");
  const emitted=[...policy.matchAll(/reply:"([a-z_]+)"/g)].map(match=>match[1]);
  const check=migration.match(/reply_kind TEXT NOT NULL CHECK\(reply_kind IN \(([\s\S]*?)\)\)/);
  assert.ok(check,"reply_kind CHECK constraint must be present");
  const accepted=[...check[1].matchAll(/'([a-z_]+)'/g)].map(match=>match[1]);
  assert.ok(emitted.length>0,"reply policy must expose its reply decisions");
  assert.deepEqual([...new Set(emitted)].sort(),[...new Set(accepted)].sort());
});
