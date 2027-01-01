import { renderPrivateCvDraft } from "./cv-draft.js";

const ARRANGEMENTS=Object.freeze(["ONSITE","HYBRID","REMOTE"]);
const EMPLOYMENT_TYPES=Object.freeze(["PERMANENT","FIXED_TERM","CONTRACT","TEMPORARY","PART_TIME","CASUAL","INTERNSHIP","APPRENTICESHIP"]);

function exactRecord(value,allowed,label) {
  if(!value || typeof value!=="object" || Array.isArray(value)) throw new TypeError(label+" is invalid");
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype && proto!==null) throw new TypeError(label+" is invalid");
  for(const key of Reflect.ownKeys(value)) {
    const d=Object.getOwnPropertyDescriptor(value,key);
    if(typeof key!=="string" || !allowed.includes(key) || !d || !d.enumerable || !Object.hasOwn(d,"value")) throw new TypeError(label+" has an unexpected field");
  }
}
function text(value,label,max=160) {
  if(typeof value!=="string" || !value.trim() || value.length>max ||
     /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) throw new TypeError(label+" is invalid");
  return value.trim();
}
function normalise(value) { return value.normalize("NFKC").toLocaleLowerCase("en-ZA").replace(/\s+/gu," "); }
function list(value,label,max,allowed=null) {
  if(value===undefined) value=[];
  if(!Array.isArray(value) || value.length>max) throw new TypeError(label+" is invalid");
  const result=[];
  for(let i=0;i<value.length;i++) {
    const d=Object.getOwnPropertyDescriptor(value,String(i));
    if(!d || !d.enumerable || !Object.hasOwn(d,"value")) throw new TypeError(label+" must contain only dense data items");
    result.push(text(d.value,label));
  }
  if(Reflect.ownKeys(value).length!==value.length+1) throw new TypeError(label+" must not contain extra array properties");
  if(new Set(result.map(normalise)).size!==result.length) throw new TypeError(label+" contains duplicates");
  if(allowed && result.some(item=>!allowed.includes(item))) throw new TypeError(label+" contains an unsupported value");
  return Object.freeze(result);
}
function freeze(value) {
  if(Array.isArray(value)) value.forEach(freeze);
  else if(value && typeof value==="object") Object.values(value).forEach(freeze);
  return value && typeof value==="object" ? Object.freeze(value) : value;
}

/**
 * Build the exact candidate shape consumed by deterministic vacancy matching.
 * Candidate claims are preserved, not independently verified. Experience and
 * location must be explicitly supplied; neither is inferred from CV dates or text.
 */
export function buildCandidateMatchingProfile(input) {
  exactRecord(input,["candidateId","confirmedCvJourney","experienceYears","location","preferredLocations","preferredWorkArrangements","preferredEmploymentTypes"],"Candidate matching profile");
  const candidateId=text(input.candidateId,"Candidate ID",100);
  const cv=input.confirmedCvJourney;
  exactRecord(cv,["version","status","intakeSession","draft","reviewText","revisionCount","reviewResponse"],"Confirmed CV journey");
  if(cv.version!==1 || cv.status!=="CANDIDATE_CONFIRMED_PRIVATE" || cv.reviewResponse!=="confirm_correct") {
    throw new Error("A candidate-confirmed private CV is required");
  }
  const rendered=renderPrivateCvDraft(cv.draft);
  if(typeof cv.reviewText!=="string" || cv.reviewText!==rendered) throw new Error("Confirmed CV review text does not match its draft");
  if(typeof input.experienceYears!=="number" || !Number.isFinite(input.experienceYears) ||
     input.experienceYears<0 || input.experienceYears>80) throw new TypeError("Candidate-stated experience years are invalid");
  const location=text(input.location,"Candidate-stated location");
  const preferredLocations=list(input.preferredLocations,"Preferred locations",30);
  const preferredWorkArrangements=list(input.preferredWorkArrangements,"Preferred work arrangements",3,ARRANGEMENTS);
  const preferredEmploymentTypes=list(input.preferredEmploymentTypes,"Preferred employment types",8,EMPLOYMENT_TYPES);
  const candidate=freeze({
    candidateId,
    skills:cv.draft.skills.map(item=>item.text),
    qualifications:cv.draft.education.map(item=>item.qualification),
    experienceYears:input.experienceYears,
    location,
    preferredLocations,
    preferredWorkArrangements,
    preferredEmploymentTypes
  });
  return freeze({
    candidate,
    provenance:{
      skills:"CANDIDATE_CONFIRMED_PRIVATE_CV",
      qualifications:"CANDIDATE_CONFIRMED_PRIVATE_CV",
      experienceYears:"CANDIDATE_STATED_NOT_VERIFIED",
      location:"CANDIDATE_STATED_NOT_VERIFIED",
      preferences:"CANDIDATE_STATED_NOT_VERIFIED",
      candidateClaimsVerified:false,
      experienceInferredFromWorkHistory:false
    },
    delivery:"PRIVATE_INTERNAL_USE_ONLY"
  });
}
