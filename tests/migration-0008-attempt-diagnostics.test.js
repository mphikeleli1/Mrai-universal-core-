import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migration = new URL("../migrations/0008_interpretation_attempt_diagnostics.sql", import.meta.url);

test("migration 0008 preserves existing attempt rows and append-only triggers", async () => {
  const db=new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE interpretation_attempts (
      attempt_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt_number INTEGER NOT NULL,
      fencing_token TEXT NOT NULL, model_role TEXT NOT NULL, model_id TEXT NOT NULL,
      prompt_version TEXT NOT NULL, prompt_sha256 TEXT NOT NULL, outcome TEXT NOT NULL,
      reason_code TEXT, attempted_at TEXT NOT NULL
    );
    CREATE TRIGGER interpretation_attempts_no_update BEFORE UPDATE ON interpretation_attempts
      BEGIN SELECT RAISE(ABORT,'interpretation attempts are append-only'); END;
    CREATE TRIGGER interpretation_attempts_no_delete BEFORE DELETE ON interpretation_attempts
      BEGIN SELECT RAISE(ABORT,'interpretation attempts are append-only'); END;`);
    const insert=db.prepare(`INSERT INTO interpretation_attempts
      (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
    insert.run("attempt-a","job-a",1,"fence-a","primary","@cf/model","v3","hash-a","invalid","SCHEMA_INVALID","2026-12-29T10:00:00.000Z");
    insert.run("attempt-b","job-b",1,"fence-b","primary","@cf/model","v3","hash-b","valid",null,"2026-12-29T10:01:00.000Z");
    const before=db.prepare("SELECT * FROM interpretation_attempts ORDER BY attempt_id").all();
    const triggerBefore=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all();
    db.exec(await readFile(migration,"utf8"));
    const after=db.prepare(`SELECT attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at
      FROM interpretation_attempts ORDER BY attempt_id`).all();
    assert.deepEqual(after,before);
    assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all(),triggerBefore);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.deepEqual(db.prepare("SELECT invalid_class,invalid_detail,invalid_sub,duration_ms FROM interpretation_attempts ORDER BY attempt_id").all().map(row=>({...row})),[
      {invalid_class:null,invalid_detail:null,invalid_sub:null,duration_ms:null},
      {invalid_class:null,invalid_detail:null,invalid_sub:null,duration_ms:null}
    ]);
    assert.throws(()=>db.prepare("UPDATE interpretation_attempts SET duration_ms=10 WHERE attempt_id='attempt-a'").run(),/append-only/);
    assert.throws(()=>db.prepare("DELETE FROM interpretation_attempts WHERE attempt_id='attempt-a'").run(),/append-only/);
  } finally { db.close(); }
});

test("migration 0008 CHECK constraints enforce diagnostic whitelists and duration bounds", async () => {
  const db=new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE interpretation_attempts (
      attempt_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt_number INTEGER NOT NULL,
      fencing_token TEXT NOT NULL, model_role TEXT NOT NULL, model_id TEXT NOT NULL,
      prompt_version TEXT NOT NULL, prompt_sha256 TEXT NOT NULL, outcome TEXT NOT NULL,
      reason_code TEXT, attempted_at TEXT NOT NULL
    );`);
    db.exec(await readFile(migration,"utf8"));
    const add=db.prepare(`INSERT INTO interpretation_attempts
      (attempt_id,job_id,attempt_number,fencing_token,model_role,model_id,prompt_version,prompt_sha256,outcome,reason_code,attempted_at,invalid_class,invalid_detail,invalid_sub,duration_ms)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const base=["attempt","job",1,"fence","primary","@cf/model","v3","hash","invalid","SCHEMA_INVALID","2026-12-29T10:00:00.000Z"];
    add.run(...base,"key_mismatch","V_KEYS","other_unknown",20000);
    for(const [column,value] of [["invalid_class","private"],["invalid_detail","PRIVATE"],["invalid_sub","private"],["duration_ms",600001],["duration_ms",-1],["duration_ms",1.5]]){
      const columns=["attempt_id","job_id","attempt_number","fencing_token","model_role","model_id","prompt_version","prompt_sha256","outcome","reason_code","attempted_at","invalid_class","invalid_detail","invalid_sub","duration_ms"];
      const vals=[...base,null,null,null,null]; vals[columns.indexOf(column)]=value; vals[0]="bad-"+column+"-"+String(value);
      assert.throws(()=>add.run(...vals),/CHECK constraint failed/);
    }
  } finally { db.close(); }
});

test("D1 repository persists runner diagnostics as append-only attempt columns", async () => {
  const db=new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE interpretation_jobs(job_id TEXT PRIMARY KEY,status TEXT,fencing_token TEXT,attempt_count INTEGER,updated_at TEXT);
      CREATE TABLE interpretation_attempts(
        attempt_id TEXT PRIMARY KEY,job_id TEXT,attempt_number INTEGER,fencing_token TEXT,model_role TEXT,model_id TEXT,
        prompt_version TEXT,prompt_sha256 TEXT,outcome TEXT,reason_code TEXT,attempted_at TEXT,
        invalid_class TEXT,invalid_detail TEXT,invalid_sub TEXT,duration_ms INTEGER
      );
      INSERT INTO interpretation_jobs VALUES('job','RUNNING','fence',0,NULL);`);
    const adapter={
      prepare(sql){return {bind(...values){return {run(){return db.prepare(sql).run(...values);}};}};},
      async batch(statements){return statements.map(statement=>{const result=statement.run();return {meta:{changes:result.changes}};});}
    };
    const { createD1InterpretationJobRepository }=await import("../src/infrastructure/interpretation/job-repository.js");
    const repository=createD1InterpretationJobRepository(adapter,{clock:{now:()=>"2026-12-29T10:00:00.000Z"},idGenerator:{next:()=>"unused"}});
    await repository.appendAttempt({attemptId:"persisted",jobId:"job",attemptNumber:1,fencingToken:"fence",modelRole:"primary",modelId:"@cf/model",promptVersion:"v3",promptSha256:"hash",outcome:"invalid",reasonCode:"SCHEMA_INVALID",attemptedAt:"2026-12-29T10:00:00.000Z",invalidClass:"key_mismatch",invalidDetail:"V_KEYS",invalidSub:null,durationMs:1234});
    await repository.appendAttempt({attemptId:"persisted-valid",jobId:"job",attemptNumber:2,fencingToken:"fence",modelRole:"primary_retry",modelId:"@cf/model",promptVersion:"v3",promptSha256:"hash",outcome:"valid",reasonCode:null,attemptedAt:"2026-12-29T10:00:01.000Z",invalidClass:null,invalidDetail:null,invalidSub:null,durationMs:5678});
    assert.deepEqual({...db.prepare("SELECT invalid_class,invalid_detail,invalid_sub,duration_ms FROM interpretation_attempts WHERE attempt_id='persisted'").get()},
      {invalid_class:"key_mismatch",invalid_detail:"V_KEYS",invalid_sub:null,duration_ms:1234});
    assert.deepEqual({...db.prepare("SELECT invalid_class,invalid_detail,invalid_sub,duration_ms FROM interpretation_attempts WHERE attempt_id='persisted-valid'").get()},
      {invalid_class:null,invalid_detail:null,invalid_sub:null,duration_ms:5678});
  } finally { db.close(); }
});
