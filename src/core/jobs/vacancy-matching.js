const EVIDENCE_STATUSES = Object.freeze(["VERIFIED_OPEN", "RECHECK_REQUIRED", "UNVERIFIED_LEAD", "CLOSED", "EXPIRED", "SUSPICIOUS"]);
const ARRANGEMENTS = Object.freeze(["ONSITE", "HYBRID", "REMOTE"]);
const EMPLOYMENT_TYPES = Object.freeze(["PERMANENT", "FIXED_TERM", "CONTRACT", "TEMPORARY", "PART_TIME", "CASUAL", "INTERNSHIP", "APPRENTICESHIP"]);
function record(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " is invalid");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " is invalid");
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !d || !d.enumerable || !Object.hasOwn(d, "value")) throw new TypeError(label + " has an unexpected field");
  }
}
function cleanText(value, label, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) throw new TypeError(label + " is invalid");
  return value.trim();
}
function normalize(value) { return value.normalize("NFKC").trim().toLocaleLowerCase("en-ZA").replace(/\s+/gu, " "); }
function textList(value, label, maxItems = 40) {
  if (!Array.isArray(value) || value.length > maxItems) throw new TypeError(label + " is invalid");
  const result = value.map(item => cleanText(item, label));
  if (new Set(result.map(normalize)).size !== result.length) throw new TypeError(label + " contains duplicates");
  return result;
}
function years(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 80) throw new TypeError(label + " is invalid");
  return value;
}
function validateCandidate(c) {
  record(c, ["candidateId","skills","qualifications","experienceYears","location","preferredLocations","preferredWorkArrangements","preferredEmploymentTypes"], "Candidate");
  const result = { candidateId: cleanText(c.candidateId,"Candidate ID",100), skills:textList(c.skills,"Candidate skills"),
    qualifications:textList(c.qualifications,"Candidate qualifications"), experienceYears:years(c.experienceYears,"Candidate experience"),
    location:cleanText(c.location,"Candidate location"), preferredLocations:textList(c.preferredLocations,"Preferred locations",30),
    preferredWorkArrangements:textList(c.preferredWorkArrangements,"Preferred work arrangements",3),
    preferredEmploymentTypes:textList(c.preferredEmploymentTypes,"Preferred employment types",8) };
  if (result.preferredWorkArrangements.some(v=>!ARRANGEMENTS.includes(v))) throw new TypeError("Preferred work arrangements are invalid");
  if (result.preferredEmploymentTypes.some(v=>!EMPLOYMENT_TYPES.includes(v))) throw new TypeError("Preferred employment types are invalid");
  return result;
}
function validateVacancy(v) {
  record(v, ["vacancyId","title","employer","location","workArrangement","employmentType","requiredSkills","preferredSkills","requiredQualifications","minimumExperienceYears","evidenceStatus"], "Vacancy");
  const result = { vacancyId:cleanText(v.vacancyId,"Vacancy ID",100), title:cleanText(v.title,"Vacancy title",200),
    employer:cleanText(v.employer,"Vacancy employer"), location:cleanText(v.location,"Vacancy location"),
    workArrangement:v.workArrangement, employmentType:v.employmentType, requiredSkills:textList(v.requiredSkills,"Required skills"),
    preferredSkills:textList(v.preferredSkills,"Preferred skills"), requiredQualifications:textList(v.requiredQualifications,"Required qualifications"),
    minimumExperienceYears:years(v.minimumExperienceYears,"Minimum experience"), evidenceStatus:v.evidenceStatus };
  if (!ARRANGEMENTS.includes(result.workArrangement)) throw new TypeError("Vacancy work arrangement is invalid");
  if (!EMPLOYMENT_TYPES.includes(result.employmentType)) throw new TypeError("Vacancy employment type is invalid");
  if (!EVIDENCE_STATUSES.includes(result.evidenceStatus)) throw new TypeError("Vacancy evidence status is invalid");
  return result;
}
function overlap(required, supplied) { const set=new Set(supplied.map(normalize)); return required.filter(x=>set.has(normalize(x))); }
function missing(required, supplied) { const set=new Set(supplied.map(normalize)); return required.filter(x=>!set.has(normalize(x))); }
function points(items, matched, weight) { return items.length ? weight*matched.length/items.length : weight; }

/** Deterministic exact-normalised comparison. Candidate claims are not independently verified. */
export function matchCandidateToVacancy(candidateInput, vacancyInput) {
  const c=validateCandidate(candidateInput), v=validateVacancy(vacancyInput);
  const matchedRequiredSkills=overlap(v.requiredSkills,c.skills), missingRequiredSkills=missing(v.requiredSkills,c.skills);
  const matchedPreferredSkills=overlap(v.preferredSkills,c.skills), missingPreferredSkills=missing(v.preferredSkills,c.skills);
  const matchedQualifications=overlap(v.requiredQualifications,c.qualifications), missingQualifications=missing(v.requiredQualifications,c.qualifications);
  const experienceMet=c.experienceYears>=v.minimumExperienceYears;
  const locationMatch=normalize(c.location)===normalize(v.location) || c.preferredLocations.some(x=>normalize(x)===normalize(v.location)) || v.workArrangement==="REMOTE";
  const workArrangementMatch=c.preferredWorkArrangements.length===0 || c.preferredWorkArrangements.includes(v.workArrangement);
  const employmentTypeMatch=c.preferredEmploymentTypes.length===0 || c.preferredEmploymentTypes.includes(v.employmentType);
  const score=Math.round(points(v.requiredSkills,matchedRequiredSkills,40)+points(v.preferredSkills,matchedPreferredSkills,10)+
    points(v.requiredQualifications,matchedQualifications,25)+(experienceMet?15:0)+(locationMatch?5:0)+
    (workArrangementMatch?3:0)+(employmentTypeMatch?2:0));
  const blockers=[];
  if(missingQualifications.length) blockers.push("REQUIRED_QUALIFICATION_MISSING");
  if(!experienceMet) blockers.push("MINIMUM_EXPERIENCE_NOT_MET");
  const matchStatus=blockers.length?"POOR_MATCH":score>=85?"STRONG_MATCH":score>=50?"POSSIBLE_MATCH":"POOR_MATCH";
  const reasons=[];
  if(matchedRequiredSkills.length) reasons.push({code:"REQUIRED_SKILLS_MATCH",items:matchedRequiredSkills});
  if(missingRequiredSkills.length) reasons.push({code:"REQUIRED_SKILLS_MISSING",items:missingRequiredSkills});
  if(matchedPreferredSkills.length) reasons.push({code:"PREFERRED_SKILLS_MATCH",items:matchedPreferredSkills});
  if(missingPreferredSkills.length) reasons.push({code:"PREFERRED_SKILLS_NOT_LISTED",items:missingPreferredSkills});
  if(matchedQualifications.length) reasons.push({code:"QUALIFICATIONS_MATCH",items:matchedQualifications});
  if(missingQualifications.length) reasons.push({code:"REQUIRED_QUALIFICATIONS_MISSING",items:missingQualifications});
  reasons.push({code:experienceMet?"EXPERIENCE_REQUIREMENT_MET":"EXPERIENCE_BELOW_REQUIREMENT",candidateYears:c.experienceYears,requiredYears:v.minimumExperienceYears});
  reasons.push({code:locationMatch?"LOCATION_MATCH":"LOCATION_NOT_PREFERRED",candidateLocation:c.location,vacancyLocation:v.location});
  reasons.push({code:workArrangementMatch?"WORK_ARRANGEMENT_MATCH":"WORK_ARRANGEMENT_NOT_PREFERRED",arrangement:v.workArrangement});
  reasons.push({code:employmentTypeMatch?"EMPLOYMENT_TYPE_MATCH":"EMPLOYMENT_TYPE_NOT_PREFERRED",employmentType:v.employmentType});
  const canPresentAsOpen=v.evidenceStatus==="VERIFIED_OPEN";
  return Object.freeze({candidateId:c.candidateId,vacancyId:v.vacancyId,vacancyTitle:v.title,employer:v.employer,matchStatus,score,
    scoreExplanation:"Fixed weighted points: required skills 40, preferred skills 10, required qualifications 25, experience 15, location 5, work arrangement 3, employment type 2. Empty requirement groups receive their full neutral weight.",
    blockingRequirements:Object.freeze(blockers),reasons:Object.freeze(reasons.map(x=>Object.freeze({...x,...(Array.isArray(x.items)?{items:Object.freeze([...x.items])}:{})}))),
    evidenceStatus:v.evidenceStatus,evidenceLabel:canPresentAsOpen?"VERIFIED_OPEN":v.evidenceStatus==="RECHECK_REQUIRED"?"RECHECK_REQUIRED":v.evidenceStatus==="UNVERIFIED_LEAD"?"UNVERIFIED_LEAD":"NOT_CURRENTLY_RECOMMENDABLE",
    canPresentAsOpen,canPrepareApplication:false,requiresCandidateSpecificApproval:true});
}
export function matchCandidateToVacancies(candidate,vacancies) {
  if(!Array.isArray(vacancies)||vacancies.length>500) throw new TypeError("Vacancies are invalid");
  const order={STRONG_MATCH:0,POSSIBLE_MATCH:1,POOR_MATCH:2};
  return Object.freeze(vacancies.map(v=>matchCandidateToVacancy(candidate,v)).sort((a,b)=>
    order[a.matchStatus]-order[b.matchStatus]||Number(b.canPresentAsOpen)-Number(a.canPresentAsOpen)||b.score-a.score||a.vacancyId.localeCompare(b.vacancyId)));
}
export const VACANCY_MATCHING_POLICY=Object.freeze({
  method:"DETERMINISTIC_EXACT_NORMALISED_MATCH",
  weights:Object.freeze({requiredSkills:40,preferredSkills:10,requiredQualifications:25,experience:15,location:5,workArrangement:3,employmentType:2}),
  thresholds:Object.freeze({strong:85,possible:50}),
  mandatoryBlockers:Object.freeze(["REQUIRED_QUALIFICATION_MISSING","MINIMUM_EXPERIENCE_NOT_MET"]),
  storesMatchResults:false,aiControlsMatching:false,candidateClaimsVerified:false
});
