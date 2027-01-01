const SOURCE_TYPES = Object.freeze([
  "OFFICIAL_EMPLOYER", "OFFICIAL_GOVERNMENT", "JOB_BOARD", "RECRUITER", "SOCIAL", "UNKNOWN"
]);
const LISTING_STATES = Object.freeze(["OPEN", "CLOSED", "UNKNOWN"]);
const DECISIONS = Object.freeze([
  "VERIFIED_OPEN", "RECHECK_REQUIRED", "UNVERIFIED_LEAD", "CLOSED", "EXPIRED", "SUSPICIOUS"
]);
const MAX_CHECK_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_RECHECK_AGE_MS = 72 * 60 * 60 * 1000;
const MAX_TITLE = 200;
const MAX_EMPLOYER = 160;
const MAX_LOCATION = 160;
const MAX_DESCRIPTION = 4000;

function plainRecord(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " is invalid");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " is invalid");
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError(label + " is invalid");
  }
}
function cleanText(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value.trim();
}
function safeHttpsUrl(value, label, optional = false) {
  if (optional && (value === null || value === undefined || value === "")) return null;
  const raw = cleanText(value, 2048, label);
  let parsed;
  try { parsed = new URL(raw); } catch { throw new TypeError(label + " is invalid"); }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
    throw new TypeError(label + " must be a public HTTPS URL");
  }
  return parsed.href;
}
function timestamp(value, label, optional = false) {
  if (optional && (value === null || value === undefined || value === "")) return null;
  const raw = cleanText(value, 40, label);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(raw) ||
      !Number.isFinite(Date.parse(raw))) throw new TypeError(label + " must be an ISO timestamp with timezone");
  return raw;
}
function freezeDeep(value) {
  if (Array.isArray(value)) value.forEach(freezeDeep);
  else if (value && typeof value === "object") Object.values(value).forEach(freezeDeep);
  return value && typeof value === "object" ? Object.freeze(value) : value;
}
function normaliseKeyPart(value) {
  return value.normalize("NFKC").toLocaleLowerCase("en-ZA").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function validateVacancy(record) {
  plainRecord(record, [
    "id", "title", "employer", "location", "sourceType", "sourceUrl",
    "employerCareersUrl", "applicationUrl", "authorityEvidenceUrl",
    "authorityConfirmed", "listingStatus", "publishedAt", "closingAt",
    "checkedAt", "feeRequired", "sensitiveCredentialsRequested", "description"
  ], "Vacancy record");
  const sourceType = record.sourceType;
  if (!SOURCE_TYPES.includes(sourceType)) throw new TypeError("Vacancy source type is invalid");
  if (!LISTING_STATES.includes(record.listingStatus)) throw new TypeError("Vacancy listing status is invalid");
  if (typeof record.authorityConfirmed !== "boolean" || typeof record.feeRequired !== "boolean" ||
      typeof record.sensitiveCredentialsRequested !== "boolean") throw new TypeError("Vacancy evidence flags are invalid");
  const authorityEvidenceUrl = safeHttpsUrl(record.authorityEvidenceUrl, "Authority evidence URL", true);
  if (record.authorityConfirmed && !authorityEvidenceUrl) throw new TypeError("Confirmed authority requires an evidence URL");
  const publishedAt = timestamp(record.publishedAt, "Publication date", true);
  const closingAt = timestamp(record.closingAt, "Closing date", true);
  const checkedAt = timestamp(record.checkedAt, "Last checked date");
  return freezeDeep({
    id: cleanText(record.id, 120, "Vacancy ID"),
    title: cleanText(record.title, MAX_TITLE, "Vacancy title"),
    employer: cleanText(record.employer, MAX_EMPLOYER, "Employer"),
    location: cleanText(record.location, MAX_LOCATION, "Location"),
    sourceType,
    sourceUrl: safeHttpsUrl(record.sourceUrl, "Source URL"),
    employerCareersUrl: safeHttpsUrl(record.employerCareersUrl, "Employer careers URL", true),
    applicationUrl: safeHttpsUrl(record.applicationUrl, "Application URL", true),
    authorityEvidenceUrl,
    authorityConfirmed: record.authorityConfirmed,
    listingStatus: record.listingStatus,
    publishedAt,
    closingAt,
    checkedAt,
    feeRequired: record.feeRequired,
    sensitiveCredentialsRequested: record.sensitiveCredentialsRequested,
    description: record.description == null || record.description === ""
      ? null : cleanText(record.description, MAX_DESCRIPTION, "Description")
  });
}
function validAsOf(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) {
    throw new TypeError("Evaluation time must be an ISO timestamp with timezone");
  }
  return Date.parse(value);
}

/**
 * Evaluate evidence supplied by a reviewed source adapter. This function does
 * not fetch pages, prove that a source is official, or establish that a person
 * saw a listing. The adapter must independently establish authority evidence.
 */
export function evaluateVacancyEvidence(input, asOf) {
  const record = validateVacancy(input);
  const now = validAsOf(asOf);
  const checked = Date.parse(record.checkedAt);
  const closing = record.closingAt === null ? null : Date.parse(record.closingAt);
  let status;
  let reason;
  const warnings = [];
  if (record.feeRequired) warnings.push("JOBSEEKER_FEE_REQUESTED");
  if (record.sensitiveCredentialsRequested) warnings.push("SENSITIVE_CREDENTIALS_REQUESTED");
  if (closing !== null && closing <= now) {
    status = "EXPIRED";
    reason = "CLOSING_DATE_PASSED";
  } else if (warnings.length > 0) {
    status = "SUSPICIOUS";
    reason = warnings[0]; 
  } else if (record.listingStatus === "CLOSED") {
    status = "CLOSED";
    reason = "SOURCE_MARKS_LISTING_CLOSED";
  } else if (checked > now) {
    status = "UNVERIFIED_LEAD";
    reason = "CHECK_TIME_IS_IN_FUTURE";
  } else if (now - checked > MAX_RECHECK_AGE_MS) {
    status = "UNVERIFIED_LEAD";
    reason = "SOURCE_CHECK_OLDER_THAN_72_HOURS";
  } else if (now - checked >= MAX_CHECK_AGE_MS) {
    status = "RECHECK_REQUIRED";
    reason = "SOURCE_CHECK_24_TO_72_HOURS_OLD";
  } else if (record.listingStatus !== "OPEN") {
    status = "UNVERIFIED_LEAD";
    reason = "SOURCE_DID_NOT_CONFIRM_OPEN_STATUS";
  } else if (!["OFFICIAL_EMPLOYER", "OFFICIAL_GOVERNMENT"].includes(record.sourceType) ||
      !record.authorityConfirmed || !record.authorityEvidenceUrl) {
    status = "UNVERIFIED_LEAD";
    reason = "OFFICIAL_SOURCE_AUTHORITY_NOT_CONFIRMED";
  } else {
    status = "VERIFIED_OPEN";
    reason = "FRESH_OPEN_LISTING_ON_CONFIRMED_OFFICIAL_SOURCE";
  }
  return freezeDeep({
    vacancy: record,
    status,
    reason,
    warnings: Object.freeze(warnings),
    checkedAt: record.checkedAt,
    evaluatedAt: asOf,
    canRecommendAsOpen: status === "VERIFIED_OPEN",
    canPrepareApplication: false,
    requiresCandidateSpecificApproval: true
  });
}

export function getVacancyDuplicateKey(input) {
  const record = validateVacancy(input);
  return [
    normaliseKeyPart(record.employer),
    normaliseKeyPart(record.title),
    normaliseKeyPart(record.location)
  ].join("|");
}

/** Groups possible duplicates without deleting, merging or selecting a winner. */
export function groupPossibleDuplicateVacancies(records) {
  if (!Array.isArray(records)) throw new TypeError("Vacancy records must be an array");
  const groups = new Map();
  for (const input of records) {
    const record = validateVacancy(input);
    const key = getVacancyDuplicateKey(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return freezeDeep([...groups.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({ key, vacancyIds: items.map(item => item.id), sourceUrls: items.map(item => item.sourceUrl) })));
}

export function buildVacancyDiscoveryReport(records, asOf) {
  if (!Array.isArray(records)) throw new TypeError("Vacancy records must be an array");
  validAsOf(asOf);
  const evaluations = records.map(record => evaluateVacancyEvidence(record, asOf));
  const counts = Object.fromEntries(DECISIONS.map(status => [status, evaluations.filter(item => item.status === status).length]));
  return freezeDeep({
    evaluatedAt: asOf,
    total: evaluations.length,
    counts,
    possibleDuplicates: groupPossibleDuplicateVacancies(records),
    results: evaluations,
    coverage: "NOT_PROVEN_COMPLETE",
    applicationPreparation: "NOT_AUTHORISED_BY_THIS_DISCOVERY_EVALUATION"
  });
}

export const VACANCY_EVIDENCE_POLICY = Object.freeze({
  maxCheckAgeHours: 24,
  maxRecheckWindowHours: 72,
  verifiedSourceTypes: Object.freeze(["OFFICIAL_EMPLOYER", "OFFICIAL_GOVERNMENT"]),
  jobBoardCanBeVerifiedAlone: false,
  socialPostCanBeVerifiedAlone: false,
  candidateFeeAllowed: false,
  sensitiveCredentialCollectionAllowed: false,
  requiresRecheckBeforeApplicationPreparation: true,
  requiresRecheckBeforeSending: true
});
