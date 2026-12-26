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
