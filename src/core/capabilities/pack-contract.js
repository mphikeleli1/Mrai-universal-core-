const KEYS = ["capability_id","label","risk_class","required_information","consent_scopes","review_requirements"];
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u;
const CODE = /^[a-z][a-z0-9._:-]{0,63}$/u;
const RISK = new Set(["low","medium","high","regulated"]);
const TEXT = value => typeof value === "string" && value.length > 0 && value.length <= 120 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
function codeList(value) {
  return Array.isArray(value) && value.length <= 20 &&
    value.every(item => typeof item === "string" && CODE.test(item)) &&
    new Set(value).size === value.length;
}
export function validateCapabilityPack(pack) {
  const fail = reason => Object.freeze({valid:false,reason});
  if (!pack || typeof pack !== "object" || Array.isArray(pack) ||
      Object.keys(pack).length !== KEYS.length || KEYS.some(key => !Object.hasOwn(pack,key))) return fail("PACK_SHAPE_INVALID");
  if (typeof pack.capability_id !== "string" || !ID.test(pack.capability_id) ||
      !TEXT(pack.label) || !RISK.has(pack.risk_class)) return fail("PACK_METADATA_INVALID");
  if (!Array.isArray(pack.required_information) || pack.required_information.length !== 0) return fail("PACK_INFORMATION_SCHEMA_NOT_EMPTY");
  if (!codeList(pack.consent_scopes) || !codeList(pack.review_requirements)) return fail("PACK_POLICY_INVALID");
  return Object.freeze({valid:true,value:Object.freeze({
    capability_id:pack.capability_id,label:pack.label,risk_class:pack.risk_class,
    required_information:Object.freeze([]),consent_scopes:Object.freeze([...pack.consent_scopes]),
    review_requirements:Object.freeze([...pack.review_requirements])
  })});
}

const CATALOGUE_STATUSES = new Set(["available","intake_only","coming_soon","unconfigured"]);
const LOCALE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/u;
const CATALOGUE_TEXT = value => typeof value === "string" && value.length > 0 &&
  value.length <= 500 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

export function validateCapabilityCatalogueEntry(entry) {
  const fail = reason => Object.freeze({valid:false,reason});
  const allowed = ["id","label","status","description","required_details"];
  if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
      Object.keys(entry).some(key => !allowed.includes(key)) ||
      ["id","label","status","description"].some(key => !Object.hasOwn(entry,key))) {
    return fail("CATALOGUE_SHAPE_INVALID");
  }
  if (typeof entry.id !== "string" || !ID.test(entry.id) ||
      !TEXT(entry.label) || entry.label.length > 80 ||
      !CATALOGUE_STATUSES.has(entry.status)) return fail("CATALOGUE_METADATA_INVALID");
  const description = entry.description;
  if (!description || typeof description !== "object" || Array.isArray(description) ||
      Object.getPrototypeOf(description) !== Object.prototype ||
      !Object.hasOwn(description,"en") || !CATALOGUE_TEXT(description.en) ||
      Object.keys(description).some(locale => !LOCALE.test(locale) || !CATALOGUE_TEXT(description[locale]))) {
    return fail("CATALOGUE_DESCRIPTION_INVALID");
  }
  const details = entry.required_details === undefined ? [] : entry.required_details;
  if (!Array.isArray(details) || details.length > 12 ||
      details.some(value => !TEXT(value) || value.length > 80)) return fail("CATALOGUE_DETAILS_INVALID");
  return Object.freeze({valid:true,value:Object.freeze({
    id:entry.id,label:entry.label,status:entry.status,
    description:Object.freeze({...description}),
    required_details:Object.freeze([...details])
  })});
}
