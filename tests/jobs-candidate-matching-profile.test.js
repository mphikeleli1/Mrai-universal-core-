import test from "node:test";
import assert from "node:assert/strict";
import {
  answerPrivateCvJourney,
  completePrivateCvJourneySection,
  createPrivateCvJourney,
  preparePrivateCvJourneyReview,
  recordPrivateCvJourneyReview,
  startPrivateCvJourney
} from "../src/core/jobs/cv-journey.js";
import { buildCandidateMatchingProfile } from "../src/core/jobs/candidate-matching-profile.js";
import { matchCandidateToVacancy } from "../src/core/jobs/vacancy-matching.js";

function confirmedCv() {
  let journey=startPrivateCvJourney(createPrivateCvJourney());
  journey=answerPrivateCvJourney(journey,"name",null,"Synthetic Candidate");
  journey=answerPrivateCvJourney(journey,"workHistory",0,{role:"Retail assistant",description:"Candidate says they served customers and handled stock."});
  journey=completePrivateCvJourneySection(journey,"workHistory");
  journey=answerPrivateCvJourney(journey,"education",0,{qualification:"Grade 12",institution:"Synthetic School"});
  journey=completePrivateCvJourneySection(journey,"education");
  journey=answerPrivateCvJourney(journey,"skills",0,{text:"Customer service",origin:"candidate"});
  journey=answerPrivateCvJourney(journey,"skills",1,{text:"Stock control",origin:"suggestion",accepted:true});
  journey=answerPrivateCvJourney(journey,"skills",2,{text:"Cash handling",origin:"suggestion",accepted:false});
  journey=completePrivateCvJourneySection(journey,"skills");
  const review=preparePrivateCvJourneyReview(journey);
  return recordPrivateCvJourneyReview(review,"confirm_correct",review.reviewText);
}
function input(overrides={}) {
  return {
    candidateId:"candidate-synthetic-001",
    confirmedCvJourney:confirmedCv(),
    experienceYears:3,
    location:"Johannesburg, Gauteng",
    preferredLocations:["Sandton","Midrand"],
    preferredWorkArrangements:["ONSITE","HYBRID"],
    preferredEmploymentTypes:["PERMANENT","FIXED_TERM"],
    ...overrides
  };
}

test("builds the exact deterministic matching shape from a confirmed private CV and explicit candidate inputs",()=>{
  const result=buildCandidateMatchingProfile(input());
  assert.deepEqual(result.candidate,{
    candidateId:"candidate-synthetic-001",
    skills:["Customer service","Stock control"],
    qualifications:["Grade 12"],
    experienceYears:3,
    location:"Johannesburg, Gauteng",
    preferredLocations:["Sandton","Midrand"],
    preferredWorkArrangements:["ONSITE","HYBRID"],
    preferredEmploymentTypes:["PERMANENT","FIXED_TERM"]
  });
  assert.equal(result.provenance.skills,"CANDIDATE_CONFIRMED_PRIVATE_CV");
  assert.equal(result.provenance.qualifications,"CANDIDATE_CONFIRMED_PRIVATE_CV");
  assert.equal(result.provenance.experienceYears,"CANDIDATE_STATED_NOT_VERIFIED");
  assert.equal(result.provenance.candidateClaimsVerified,false);
  assert.equal(result.provenance.experienceInferredFromWorkHistory,false);
  assert.equal(result.delivery,"PRIVATE_INTERNAL_USE_ONLY");
  assert.ok(Object.isFrozen(result.candidate));
  assert.ok(Object.isFrozen(result.candidate.skills));
});

test("does not include a suggested skill the candidate rejected",()=>{
  const result=buildCandidateMatchingProfile(input());
  assert.equal(result.candidate.skills.includes("Cash handling"),false);
});

test("rejects an unconfirmed CV and a changed displayed CV text",()=>{
  const cv=confirmedCv();
  assert.throws(()=>buildCandidateMatchingProfile(input({confirmedCvJourney:{...cv,status:"AWAITING_CANDIDATE_REVIEW",reviewResponse:null}})),/candidate-confirmed/);
  assert.throws(()=>buildCandidateMatchingProfile(input({confirmedCvJourney:{...cv,reviewText:cv.reviewText+" altered"}})),/does not match/);
});

test("requires explicit candidate-stated experience and location; does not infer from work history",()=>{
  assert.throws(()=>buildCandidateMatchingProfile(input({experienceYears:undefined})),/experience years/);
  assert.throws(()=>buildCandidateMatchingProfile(input({experienceYears:null})),/experience years/);
  assert.throws(()=>buildCandidateMatchingProfile(input({experienceYears:81})),/experience years/);
  assert.throws(()=>buildCandidateMatchingProfile(input({location:""})),/location/);
});

test("validates preference choices and rejects duplicate normalized locations",()=>{
  assert.throws(()=>buildCandidateMatchingProfile(input({preferredWorkArrangements:["ONSITE","REMOTEISH"]})),/unsupported/);
  assert.throws(()=>buildCandidateMatchingProfile(input({preferredEmploymentTypes:["FULL_TIME"]})),/unsupported/);
  assert.throws(()=>buildCandidateMatchingProfile(input({preferredLocations:["Sandton"," sandton "]})),/duplicates/);
  const sparse=[];
  sparse.length=1;
  assert.throws(()=>buildCandidateMatchingProfile(input({preferredLocations:sparse})),/dense data items/);
  const decorated=["Sandton"];
  decorated.extra="not allowed";
  assert.throws(()=>buildCandidateMatchingProfile(input({preferredLocations:decorated})),/extra array properties/);
});

test("rejects unexpected fields rather than allowing AI or callers to add trusted match inputs",()=>{
  assert.throws(()=>buildCandidateMatchingProfile({...input(),verified:true}),/unexpected field/);
});


test("assembled candidate profile feeds deterministic matching without adding inferred claims",()=>{
  const profile=buildCandidateMatchingProfile(input());
  const match=matchCandidateToVacancy(profile.candidate,{
    vacancyId:"vacancy-synthetic-profile-001",
    title:"Retail Assistant",
    employer:"Example Retail",
    location:"Johannesburg, Gauteng",
    workArrangement:"ONSITE",
    employmentType:"PERMANENT",
    requiredSkills:["Customer service","Stock control"],
    preferredSkills:[],
    requiredQualifications:["Grade 12"],
    minimumExperienceYears:2,
    evidenceStatus:"VERIFIED_OPEN"
  });
  assert.equal(match.matchStatus,"STRONG_MATCH");
  assert.equal(match.canPresentAsOpen,true);
  assert.equal(match.canPrepareApplication,false);
  assert.equal(profile.provenance.candidateClaimsVerified,false);
});
