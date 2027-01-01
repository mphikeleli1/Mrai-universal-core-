import { evaluateVacancyEvidence } from "./vacancy-discovery.js";
import { evaluateVacancySourceAccess, getVacancySource } from "./source-access-registry.js";

function exactRecord(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Vacancy lead is invalid");
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype && proto!==null) throw new TypeError("Vacancy lead is invalid");
  for(const key of Reflect.ownKeys(value)) {
    const d=Object.getOwnPropertyDescriptor(value,key);
    if(typeof key!=="string" || !allowed.includes(key) || !d || !d.enumerable || !Object.hasOwn(d,"value")) throw new TypeError("Vacancy lead has an unexpected field");
  }
}
function clean(value,label,max) {
  if(typeof value!=="string" || !value.trim() || value.length>max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) throw new TypeError(label+" is invalid");
  return value.trim();
}
function time(value,label,optional=false) {
  if(optional && (value==null || value==="")) return null;
  const v=clean(value,label,40);
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(v) || !Number.isFinite(Date.parse(v))) throw new TypeError(label+" must be an ISO timestamp with timezone");
  return v;
}
function url(value) {
  const v=clean(value,"Source URL",2048);
  let parsed;
  try { parsed=new URL(v); } catch { throw new TypeError("Source URL is invalid"); }
  if(parsed.protocol!=="https:" || !parsed.hostname || parsed.username || parsed.password) throw new TypeError("Source URL must be HTTPS and cannot contain credentials");
  return parsed.href;
}
function freezeDeep(value) {
  if(Array.isArray(value)) value.forEach(freezeDeep);
  else if(value && typeof value==="object") Object.values(value).forEach(freezeDeep);
  return value && typeof value==="object" ? Object.freeze(value) : value;
}

/** Capture a manually supplied lead. Never fetches or verifies its source. */
export function captureVacancyLead(input) {
  exactRecord(input,["leadId","sourceId","title","employer","location","sourceUrl","description","publishedAt","closingAt","capturedAt","feeRequested","sensitiveCredentialsRequested"]);
  const leadId=clean(input.leadId,"Lead ID",120);
  const sourceId=input.sourceId==null ? null : clean(input.sourceId,"Source ID",120);
  const title=clean(input.title,"Vacancy title",200);
  const employer=clean(input.employer,"Employer",160);
  const location=clean(input.location,"Location",160);
  const sourceUrl=url(input.sourceUrl);
  const capturedAt=time(input.capturedAt,"Capture time");
  const publishedAt=time(input.publishedAt,"Publication date",true);
  const closingAt=time(input.closingAt,"Closing date",true);
  const description=input.description==null || input.description==="" ? null : clean(input.description,"Description",4000);
  if(input.feeRequested!==undefined && typeof input.feeRequested!=="boolean") throw new TypeError("Fee-request observation must be boolean");
  if(input.sensitiveCredentialsRequested!==undefined && typeof input.sensitiveCredentialsRequested!=="boolean") throw new TypeError("Credential-request observation must be boolean");

  const source=sourceId===null ? null : getVacancySource(sourceId);
  const sourceAccess=sourceId===null
    ? {sourceId:null,status:"UNKNOWN_SOURCE",automatedAccessAllowed:false,reason:"SOURCE_NOT_REGISTERED"}
    : evaluateVacancySourceAccess(sourceId);
  const checked=evaluateVacancyEvidence({
    id:leadId,title,employer,location,sourceType:source?.sourceType ?? "UNKNOWN",
    sourceUrl,employerCareersUrl:null,applicationUrl:null,authorityEvidenceUrl:null,
    authorityConfirmed:false,listingStatus:"UNKNOWN",publishedAt,closingAt,checkedAt:capturedAt,
    feeRequired:input.feeRequested===true,
    sensitiveCredentialsRequested:input.sensitiveCredentialsRequested===true,
    description
  },capturedAt);

  return freezeDeep({
    lead:{id:leadId,sourceId,sourceLabel:source?.label ?? "Unregistered source",
      sourceType:source?.sourceType ?? "UNKNOWN",sourceUrl,title,employer,location,description,
      publishedAt,closingAt,capturedAt,feeRequestObserved:input.feeRequested===true,
      credentialRequestObserved:input.sensitiveCredentialsRequested===true,
      feeAndCredentialScreening:input.feeRequested===undefined || input.sensitiveCredentialsRequested===undefined ? "PARTIALLY_ASSESSED" : "ASSESSED"},
    sourceAccess,
    evidence:{status:checked.status,reason:checked.reason,warnings:checked.warnings,
      canRecommendAsOpen:false,canPrepareApplication:false},
    automationAllowed:false,networkAccessPerformed:false
  });
}
