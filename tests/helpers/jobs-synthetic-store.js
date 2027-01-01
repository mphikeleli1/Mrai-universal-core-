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
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const AUDIT_EVENTS=Object.freeze(["CREATED","READ","UPDATED","DELETED","EXPIRED","ACCESS_DENIED"]);
const ACTORS=Object.freeze(["CANDIDATE","SYSTEM","CORE"]);
const DELETION_TYPES=Object.freeze(["IN_PROGRESS_CV_ANSWERS","CONFIRMED_PRIVATE_CV_DRAFT","EARLIER_CV_VERSION","INTERVIEW_PRACTICE_ANSWERS","VACANCY_EVIDENCE"]);
function iso(value,label){const t=Date.parse(value);if(typeof value!=="string"||!Number.isFinite(t)||new Date(t).toISOString()!==value)throw new TypeError(label+" must be a canonical ISO timestamp");return t;}
function plain(value,label){if(!value||typeof value!=="object"||Array.isArray(value))throw new TypeError(label+" is invalid");const p=Object.getPrototypeOf(value);if(p!==Object.prototype&&p!==null)throw new TypeError(label+" is invalid");}
function exactKeys(payload,keys,label){plain(payload,label);const actual=Reflect.ownKeys(payload);if(actual.some(k=>typeof k!=="string"||!keys.includes(k))||keys.some(k=>!Object.hasOwn(payload,k)))throw new TypeError(label+" has an unexpected or missing field");}
function safeId(value,label){if(typeof value!=="string"||!ID.test(value))throw new TypeError(label+" must be a bounded identifier");}
function safeText(value,label,max=200){if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" must be bounded non-empty text");}
function validatePayload(type,payload){
 if(type==="IN_PROGRESS_CV_ANSWERS"||type==="INTERVIEW_PRACTICE_ANSWERS"){
  exactKeys(payload,["answer"],"Answer payload");safeText(payload.answer,"Answer",4000);return;
 }
 if(type==="CONFIRMED_PRIVATE_CV_DRAFT"){
  exactKeys(payload,["draftText"],"Private draft payload");safeText(payload.draftText,"Private draft",12000);return;
 }
 if(type==="EARLIER_CV_VERSION"){
  exactKeys(payload,["version"],"Earlier CV version payload");
  if(!Number.isSafeInteger(payload.version)||payload.version<1)throw new TypeError("Version must be a positive integer");return;
 }
 if(type==="VACANCY_EVIDENCE"){
  exactKeys(payload,["synthetic"],"Vacancy evidence payload");
  if(payload.synthetic!==true)throw new TypeError("Vacancy evidence fixture must be synthetic");return;
 }
 if(type==="SECURITY_AUDIT_LOG"){
  exactKeys(payload,["recordId","event","occurredAt","actorCategory"],"Audit metadata");
  safeId(payload.recordId,"Audit record ID");
  if(!AUDIT_EVENTS.includes(payload.event))throw new TypeError("Audit event is not permitted");
  iso(payload.occurredAt,"Audit occurrence time");
  if(!ACTORS.includes(payload.actorCategory))throw new TypeError("Audit actor category is not permitted");return;
 }
 if(type==="DELETION_EXPIRY_RECORD"){
  exactKeys(payload,["recordId","recordType","occurredAt"],"Deletion metadata");
  safeId(payload.recordId,"Deletion record ID");
  if(!DELETION_TYPES.includes(payload.recordType))throw new TypeError("Deletion record type is not permitted");
  iso(payload.occurredAt,"Deletion occurrence time");return;
 }
 throw new TypeError("Record type is not permitted; match results are never stored");
}
function expiry(type,anchor){const date=new Date(anchor),policy=RETENTION[type];if(policy.months)date.setUTCMonth(date.getUTCMonth()+policy.months);else date.setTime(date.getTime()+policy.days*86400000);return date.toISOString();}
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
   safeId(recordId,"Synthetic record ID");safeId(ownerId,"Synthetic owner ID");
   const created=iso(createdAt,"Created time"),activity=iso(lastActivityAt,"Last activity time");
   const anchor=recordType==="VACANCY_EVIDENCE"?iso(checkedAt,"Vacancy checked time"):(RETENTION[recordType].metadataOnly?created:activity);
   if(activity<created)throw new TypeError("Last activity cannot precede creation");
   validatePayload(recordType,payload);
   const expiresAt=expiry(recordType,anchor);
   insert.run(recordId,ownerId,recordType,JSON.stringify(payload),createdAt,lastActivityAt,expiresAt);
   if(recordType==="EARLIER_CV_VERSION")for(const row of older.all(ownerId))remove.run(row.record_id);
   return Object.freeze({recordId,recordType,expiresAt});
  },
  get(recordId,ownerId,now){
   const at=iso(now,"Read time"),row=get.get(recordId);
   if(!row||row.owner_id!==ownerId||row.expires_at<=new Date(at).toISOString())return null;
   return Object.freeze({...row,payload:JSON.parse(row.payload_json)});
  },
  deleteRecord(recordId,ownerId){return db.prepare("DELETE FROM synthetic_job_records WHERE record_id=? AND owner_id=?").run(recordId,ownerId).changes===1;},
  touch(recordId,ownerId,lastActivityAt,now=lastActivityAt){
   const at=iso(now,"Touch time"),row=get.get(recordId);
   if(!row||row.owner_id!==ownerId||row.expires_at<=new Date(at).toISOString())return false;
   const type=row.record_type;
   if(["VACANCY_EVIDENCE","SECURITY_AUDIT_LOG","DELETION_EXPIRY_RECORD"].includes(type))throw new Error("This record type cannot extend retention through activity");
   const activity=iso(lastActivityAt,"Last activity time");
   if(activity>at)throw new TypeError("Last activity cannot be in the future");
   db.prepare("UPDATE synthetic_job_records SET last_activity_at=?,expires_at=? WHERE record_id=? AND owner_id=?").run(lastActivityAt,expiry(type,activity),recordId,ownerId);
   return true;
  },
  purgeExpired(now){const at=iso(now,"Purge time");return db.prepare("DELETE FROM synthetic_job_records WHERE expires_at<=?").run(new Date(at).toISOString()).changes;},
  count(){return db.prepare("SELECT COUNT(*) AS count FROM synthetic_job_records").get().count;}
 });
}
export const SYNTHETIC_JOBS_RETENTION_POLICY=RETENTION;
