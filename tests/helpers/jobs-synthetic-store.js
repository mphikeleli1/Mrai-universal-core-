const RETENTION=Object.freeze({
 IN_PROGRESS_CV_ANSWERS:Object.freeze({days:30,from:"LAST_ACTIVITY"}),
 CONFIRMED_PRIVATE_CV_DRAFT:Object.freeze({months:12,from:"LAST_ACTIVITY"}),
 EARLIER_CV_VERSION:Object.freeze({months:12,from:"LAST_ACTIVITY",maxPerOwner:3}),
 INTERVIEW_PRACTICE_ANSWERS:Object.freeze({days:90,from:"LAST_ACTIVITY"}),
 VACANCY_EVIDENCE:Object.freeze({days:3,from:"CHECKED_AT"}),
 SECURITY_AUDIT_LOG:Object.freeze({months:12,from:"CREATED_AT",metadataOnly:true}),
 DELETION_EXPIRY_RECORD:Object.freeze({months:12,from:"CREATED_AT",metadataOnly:true})
});
const TYPES=Object.freeze(Object.keys(RETENTION));
function iso(value,label){const t=Date.parse(value);if(typeof value!=="string"||!Number.isFinite(t)||new Date(t).toISOString()!==value)throw new TypeError(label+" must be a canonical ISO timestamp");return t;}
function plain(value,label){if(!value||typeof value!=="object"||Array.isArray(value))throw new TypeError(label+" is invalid");const p=Object.getPrototypeOf(value);if(p!==Object.prototype&&p!==null)throw new TypeError(label+" is invalid");}
function expiry(type,anchor){const date=new Date(anchor),policy=RETENTION[type];if(policy.months)date.setUTCMonth(date.getUTCMonth()+policy.months);else date.setTime(date.getTime()+policy.days*86400000);return date.toISOString();}
function metadataOnly(payload,type){plain(payload,"Metadata payload");const allowed=type==="DELETION_EXPIRY_RECORD"?["recordId","recordType","occurredAt"]:["recordId","event","occurredAt","actorCategory"];for(const key of Reflect.ownKeys(payload))if(typeof key!=="string"||!allowed.includes(key))throw new TypeError(type==="DELETION_EXPIRY_RECORD"?"Deletion records may contain IDs and dates only":"Audit records must contain metadata only");if(Object.values(payload).some(v=>typeof v!=="string"||v.length>200))throw new TypeError("Metadata values must be short strings");}
/** Test-only repository; caller supplies an isolated SQLite database. Not a production adapter. */
export function createSyntheticJobsTestStore(db){
 if(!db||typeof db.exec!=="function"||typeof db.prepare!=="function")throw new TypeError("An isolated SQLite test database is required");
 db.exec(`CREATE TABLE IF NOT EXISTS synthetic_job_records(record_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,record_type TEXT NOT NULL,payload_json TEXT NOT NULL,created_at TEXT NOT NULL,last_activity_at TEXT NOT NULL,expires_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_synthetic_job_records_expiry ON synthetic_job_records(expires_at);
 CREATE INDEX IF NOT EXISTS idx_synthetic_job_records_owner_type ON synthetic_job_records(owner_id,record_type,created_at);`);
 const insert=db.prepare("INSERT INTO synthetic_job_records(record_id,owner_id,record_type,payload_json,created_at,last_activity_at,expires_at) VALUES(?,?,?,?,?,?,?)");
 const get=db.prepare("SELECT * FROM synthetic_job_records WHERE record_id=?"),remove=db.prepare("DELETE FROM synthetic_job_records WHERE record_id=?");
 const older=db.prepare("SELECT record_id FROM synthetic_job_records WHERE owner_id=? AND record_type='EARLIER_CV_VERSION' ORDER BY created_at DESC,record_id DESC LIMIT -1 OFFSET 3");
 return Object.freeze({
  save({recordId,ownerId,recordType,payload,createdAt,lastActivityAt=createdAt,checkedAt=null}){
   if(!TYPES.includes(recordType))throw new TypeError("Record type is not permitted; match results are never stored");
   if(typeof recordId!=="string"||!recordId.trim()||typeof ownerId!=="string"||!ownerId.trim())throw new TypeError("Synthetic record and owner IDs are required");
   const created=iso(createdAt,"Created time"),activity=iso(lastActivityAt,"Last activity time");
   const anchor=recordType==="VACANCY_EVIDENCE"?iso(checkedAt,"Vacancy checked time"):(recordType==="SECURITY_AUDIT_LOG"||recordType==="DELETION_EXPIRY_RECORD"?created:activity);
   if(RETENTION[recordType].metadataOnly)metadataOnly(payload,recordType);else plain(payload,"Record payload");
   const expiresAt=expiry(recordType,anchor);
   insert.run(recordId.trim(),ownerId.trim(),recordType,JSON.stringify(payload),createdAt,lastActivityAt,expiresAt);
   if(recordType==="EARLIER_CV_VERSION")for(const row of older.all(ownerId.trim()))remove.run(row.record_id);
   return Object.freeze({recordId:recordId.trim(),recordType,expiresAt});
  },
  get(recordId,ownerId){const row=get.get(recordId);if(!row||row.owner_id!==ownerId)return null;return Object.freeze({...row,payload:JSON.parse(row.payload_json)});},
  deleteRecord(recordId,ownerId){return db.prepare("DELETE FROM synthetic_job_records WHERE record_id=? AND owner_id=?").run(recordId,ownerId).changes===1;},
  touch(recordId,ownerId,lastActivityAt){const row=get.get(recordId);if(!row||row.owner_id!==ownerId)return false;const type=row.record_type;if(["VACANCY_EVIDENCE","SECURITY_AUDIT_LOG","DELETION_EXPIRY_RECORD"].includes(type))throw new Error("This record type cannot extend retention through activity");const at=iso(lastActivityAt,"Last activity time");db.prepare("UPDATE synthetic_job_records SET last_activity_at=?,expires_at=? WHERE record_id=? AND owner_id=?").run(lastActivityAt,expiry(type,at),recordId,ownerId);return true;},
  purgeExpired(now){const at=iso(now,"Purge time");return db.prepare("DELETE FROM synthetic_job_records WHERE expires_at<=?").run(new Date(at).toISOString()).changes;},
  count(){return db.prepare("SELECT COUNT(*) AS count FROM synthetic_job_records").get().count;}
 });
}
export const SYNTHETIC_JOBS_RETENTION_POLICY=RETENTION;
