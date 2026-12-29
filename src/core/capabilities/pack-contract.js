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
const CATALOGUE_KINDS = new Set(["os","capability","destination"]);
const LOCALE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/u;
const COUNTRY_CODES = new Set("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" "));
const CATALOGUE_TEXT = value => typeof value === "string" && value.length > 0 &&
  value.length <= 500 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

export function validateCapabilityCatalogueEntry(entry, {osIds=null}={}) {
  const fail = reason => Object.freeze({valid:false,reason});
  const allowed = ["id","label","status","description","required_details","kind","serves","open_scope","jurisdictions","hint"];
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

  // Legacy test fixtures may omit the new taxonomy fields. Production catalogue
  // entries use the complete typed shape; whenever kind is present, enforce it.
  if (entry.kind !== undefined) {
    if (!CATALOGUE_KINDS.has(entry.kind)) return fail("CATALOGUE_KIND_INVALID");
    if (entry.hint === undefined) return fail("CATALOGUE_HINT_INVALID");
    if (entry.kind === "os") {
      if (Object.hasOwn(entry,"serves")) return fail("CATALOGUE_OS_SERVES_INVALID");
    } else {
      if (!Array.isArray(entry.serves) || entry.serves.length === 0 || entry.serves.length > 20 ||
          entry.serves.some(id => typeof id !== "string" || !ID.test(id)) ||
          new Set(entry.serves).size !== entry.serves.length) return fail("CATALOGUE_SERVES_INVALID");
      if (osIds && entry.serves.some(id => !osIds.has(id))) return fail("CATALOGUE_SERVES_UNKNOWN_OS");
    }
  } else if (Object.hasOwn(entry,"serves")) {
    return fail("CATALOGUE_KIND_INVALID");
  }

  if (entry.open_scope !== undefined &&
      (typeof entry.open_scope !== "boolean" || entry.kind !== "os")) {
    return fail("CATALOGUE_OPEN_SCOPE_INVALID");
  }
  if (entry.jurisdictions !== undefined &&
      (!Array.isArray(entry.jurisdictions) || entry.jurisdictions.length === 0 || entry.jurisdictions.length > 20 ||
       entry.jurisdictions.some(code => typeof code !== "string" || !COUNTRY_CODES.has(code)) ||
       new Set(entry.jurisdictions).size !== entry.jurisdictions.length)) {
    return fail("CATALOGUE_JURISDICTIONS_INVALID");
  }
  if (entry.hint !== undefined &&
      (typeof entry.hint !== "string" || entry.hint.length === 0 || entry.hint.length > 60 ||
       /[\u0000-\u001f\u007f-\u009f]/u.test(entry.hint))) {
    return fail("CATALOGUE_HINT_INVALID");
  }

  return Object.freeze({valid:true,value:Object.freeze({
    id:entry.id,label:entry.label,status:entry.status,
    description:Object.freeze({...description}),
    required_details:Object.freeze([...details]),
    ...(entry.kind === undefined ? {} : {kind:entry.kind}),
    ...(entry.serves === undefined ? {} : {serves:Object.freeze([...entry.serves])}),
    ...(entry.open_scope === undefined ? {} : {open_scope:entry.open_scope}),
    ...(entry.jurisdictions === undefined ? {} : {jurisdictions:Object.freeze([...entry.jurisdictions])}),
    ...(entry.hint === undefined ? {} : {hint:entry.hint})
  })});
}
