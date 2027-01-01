import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  createPrivateCvJourney,
  startPrivateCvJourney,
  answerPrivateCvJourney,
  completePrivateCvJourneySection,
  preparePrivateCvJourneyReview,
  recordPrivateCvJourneyReview
} from "../src/core/jobs/cv-journey.js";
import { evaluateVacancyEvidence } from "../src/core/jobs/vacancy-discovery.js";
import { matchCandidateToVacancy } from "../src/core/jobs/vacancy-matching.js";
import { preparePrivateApplicationPackage } from "../src/core/jobs/application-preparation.js";
import {
  createCandidateApplicationApprovalRequest,
  evaluateCandidateApplicationApproval,
  evaluateApplicationPreSubmission,
  createApplicationLifecycle,
  transitionApplicationLifecycle
} from "../src/core/jobs/application-lifecycle.js";

const T0 = "2027-01-01T12:00:00.000Z";
const T1 = "2027-01-01T12:02:00.000Z";
const T2 = "2027-01-01T12:03:00.000Z";
const T3 = "2027-01-01T12:04:00.000Z";
const T4 = "2027-01-01T12:05:00.000Z";
const EXPIRY = "2027-01-01T12:15:00.000Z";
const PHONE = "+27820000001";
const CANDIDATE_ID = "candidate-e2e-synthetic-001";
const APPLICATION_ID = "application-e2e-synthetic-001";

function completeCandidateCv() {
  let journey = startPrivateCvJourney(createPrivateCvJourney());
  journey = answerPrivateCvJourney(journey, "name", null, "Synthetic Candidate");
  journey = answerPrivateCvJourney(journey, "workHistory", 0, {
    role: "Retail assistant",
    description: "Candidate says they served customers and handled stock."
  });
  journey = completePrivateCvJourneySection(journey, "workHistory");
  journey = answerPrivateCvJourney(journey, "education", 0, {
    qualification: "Grade 12",
    institution: "Synthetic High School"
  });
  journey = completePrivateCvJourneySection(journey, "education");
  journey = answerPrivateCvJourney(journey, "skills", 0, {
    text: "Customer service",
    origin: "candidate"
  });
  journey = answerPrivateCvJourney(journey, "skills", 1, {
    text: "Stock control",
    origin: "suggestion",
    accepted: true
  });
  journey = answerPrivateCvJourney(journey, "skills", 2, {
    text: "Cash handling",
    origin: "suggestion",
    accepted: false
  });
  journey = completePrivateCvJourneySection(journey, "skills");
  const review = preparePrivateCvJourneyReview(journey);
  return recordPrivateCvJourneyReview(review, "confirm_correct", review.reviewText);
}

function vacancyRecord(overrides = {}) {
  return {
    id: "vacancy-e2e-synthetic-001",
    title: "Retail Assistant",
    employer: "Example Retail (Pty) Ltd",
    location: "Johannesburg",
    sourceType: "OFFICIAL_EMPLOYER",
    sourceUrl: "https://example.org/careers/retail-assistant",
    employerCareersUrl: "https://example.org/careers",
    applicationUrl: "https://example.org/apply/retail-assistant",
    authorityEvidenceUrl: "https://example.org/about",
    authorityConfirmed: true,
    listingStatus: "OPEN",
    publishedAt: "2026-12-31T08:00:00Z",
    closingAt: "2027-01-31T23:59:00Z",
    checkedAt: "2027-01-01T11:30:00Z",
    feeRequired: false,
    sensitiveCredentialsRequested: false,
    description: "Synthetic vacancy fixture.",
    ...overrides
  };
}

function candidateFromCv(draft) {
  return {
    candidateId: CANDIDATE_ID,
    skills: draft.skills.map(item => item.text),
    qualifications: draft.education.map(item => item.qualification),
    // Experience is a separate candidate-stated input; it is not inferred from CV text.
    experienceYears: 3,
    location: "Johannesburg",
    preferredLocations: ["Johannesburg", "Sandton"],
    preferredWorkArrangements: ["ONSITE", "HYBRID"],
    preferredEmploymentTypes: ["PERMANENT", "FIXED_TERM"]
  };
}

function vacancyForMatching(evidence) {
  return {
    vacancyId: evidence.vacancy.id,
    title: evidence.vacancy.title,
    employer: evidence.vacancy.employer,
    location: evidence.vacancy.location,
    workArrangement: "ONSITE",
    employmentType: "PERMANENT",
    requiredSkills: ["Customer service", "Stock control"],
    preferredSkills: ["Cash handling"],
    requiredQualifications: ["Grade 12"],
    minimumExperienceYears: 2,
    evidenceStatus: evidence.status
  };
}

function lifecycleAction(actionId, action, approval = null) {
  return {
    actionId,
    action,
    actorCandidateId: CANDIDATE_ID,
    occurredAt: action === "APPROVE" ? T2 : action === "QUEUE" ? T3 : action === "WITHDRAW" ? T4 : T1,
    outcome: null,
    evidenceClass: null,
    approval
  };
}

test("synthetic candidate journey joins CV, vacancy verification, matching, private package and candidate approval without execution", async () => {
  const cvJourney = completeCandidateCv();
  assert.equal(cvJourney.status, "CANDIDATE_CONFIRMED_PRIVATE");
  assert.equal(cvJourney.draft.delivery, "PRIVATE_ONLY");
  assert.deepEqual(cvJourney.draft.skills.map(item => item.text), [
    "Customer service",
    "Stock control"
  ]);
  assert.equal(cvJourney.draft.skills.some(item => item.text === "Cash handling"), false);

  const vacancy = vacancyRecord();
  const evidence = evaluateVacancyEvidence(vacancy, T0);
  assert.equal(evidence.status, "VERIFIED_OPEN");

  const match = matchCandidateToVacancy(
    candidateFromCv(cvJourney.draft),
    vacancyForMatching(evidence)
  );
  assert.equal(match.matchStatus, "STRONG_MATCH");
  assert.equal(match.canPresentAsOpen, true);
  assert.equal(match.canPrepareApplication, false);

  const prepared = preparePrivateApplicationPackage({
    candidateId: CANDIDATE_ID,
    candidateName: cvJourney.draft.name,
    candidateConfirmedCv: true,
    cvDraft: cvJourney.draft,
    cvReview: {
      status: cvJourney.status,
      response: cvJourney.reviewResponse,
      reviewedText: cvJourney.reviewText
    },
    vacancyRecord: vacancy,
    asOf: T0,
    applicationQuestions: [
      { id: "availability", prompt: "When can you start?", required: true },
      { id: "experience", prompt: "Describe your relevant experience.", required: true }
    ],
    candidateAnswers: [
      { questionId: "availability", answer: "After two weeks." },
      { questionId: "experience", answer: "I have three years of retail experience." }
    ],
    coverLetterStatements: ["I enjoy helping customers and keeping stock organised."]
  });
  assert.equal(prepared.package.status, "AWAITING_CANDIDATE_PACKAGE_REVIEW");
  assert.equal(prepared.package.submission, "NOT_SUBMITTED");
  assert.equal(prepared.package.delivery, "PRIVATE_ONLY");
  assert.deepEqual(prepared.package.missingRequiredQuestions, []);

  const approvalRequest = await createCandidateApplicationApprovalRequest({
    requestId: "approval-e2e-synthetic-001",
    applicationId: APPLICATION_ID,
    candidateId: CANDIDATE_ID,
    candidatePhoneE164: PHONE,
    applicationPackage: prepared.package,
    displayedPackageText: prepared.renderedText,
    requestedAt: T1,
    expiresAt: EXPIRY
  }, webcrypto);
  const approval = await evaluateCandidateApplicationApproval({
    request: approvalRequest,
    applicationPackage: prepared.package,
    displayedPackageText: prepared.renderedText,
    reply: { fromPhoneE164: PHONE, text: "approved", receivedAt: T2 },
    asOf: T2
  }, webcrypto);
  assert.equal(approval.status, "APPROVED_FOR_SIMULATION_ONLY");

  const finalGate = await evaluateApplicationPreSubmission({
    applicationId: APPLICATION_ID,
    candidateId: CANDIDATE_ID,
    candidatePhoneE164: PHONE,
    applicationPackage: prepared.package,
    displayedPackageText: prepared.renderedText,
    approval,
    vacancyRecord: vacancy,
    asOf: T2,
    lifecycleStatus: "APPROVED_FOR_SIMULATION_ONLY"
  }, webcrypto);
  assert.equal(finalGate.status, "READY_FOR_SIMULATED_HANDOFF_ONLY");
  assert.equal(finalGate.liveSubmissionAllowed, false);
  assert.equal(finalGate.executionPerformed, false);

  let lifecycle = createApplicationLifecycle({
    applicationId: APPLICATION_ID,
    candidateId: CANDIDATE_ID,
    packageFingerprint: approval.packageFingerprint,
    createdAt: T0
  });
  lifecycle = transitionApplicationLifecycle(lifecycle, lifecycleAction("request-approval", "REQUEST_APPROVAL"));
  lifecycle = transitionApplicationLifecycle(lifecycle, lifecycleAction("approve", "APPROVE", {
    status: approval.status,
    requestId: approval.requestId,
    applicationId: approval.applicationId,
    candidateId: approval.candidateId,
    candidatePhoneE164: approval.candidatePhoneE164,
    packageFingerprint: approval.packageFingerprint,
    approvedAt: approval.approvedAt,
    expiresAt: approval.expiresAt,
    approvalPhrase: approval.approvalPhrase,
    liveMessageSent: false,
    liveSubmissionAllowed: false
  }));
  assert.equal(lifecycle.status, "APPROVED_FOR_SIMULATION_ONLY");

  lifecycle = transitionApplicationLifecycle(lifecycle, lifecycleAction("queue", "QUEUE"));
  assert.equal(lifecycle.status, "QUEUED");
  lifecycle = transitionApplicationLifecycle(lifecycle, lifecycleAction("withdraw", "WITHDRAW"));
  assert.equal(lifecycle.status, "WITHDRAWN");
  assert.equal(lifecycle.approvalStatus, "INVALIDATED");
  assert.equal(lifecycle.queueStatus, "CANCELLED");
  assert.equal(lifecycle.submission, "NOT_SUBMITTED");
  assert.equal(approval.liveSubmissionAllowed, false);
});

test("end-to-end journey blocks stale vacancies and altered candidate packages", async () => {
  const cvJourney = completeCandidateCv();
  const staleVacancy = vacancyRecord({ checkedAt: "2026-12-31T11:00:00Z" });
  const evidence = evaluateVacancyEvidence(staleVacancy, T0);
  assert.equal(evidence.status, "RECHECK_REQUIRED");
  const match = matchCandidateToVacancy(candidateFromCv(cvJourney.draft), vacancyForMatching(evidence));
  assert.equal(match.matchStatus, "STRONG_MATCH");
  assert.equal(match.canPresentAsOpen, false);
  assert.equal(match.canPrepareApplication, false);

  const prepared = preparePrivateApplicationPackage({
    candidateId: CANDIDATE_ID,
    candidateName: cvJourney.draft.name,
    candidateConfirmedCv: true,
    cvDraft: cvJourney.draft,
    cvReview: { status: cvJourney.status, response: cvJourney.reviewResponse, reviewedText: cvJourney.reviewText },
    vacancyRecord: vacancyRecord(),
    asOf: T0,
    applicationQuestions: [],
    candidateAnswers: [],
    coverLetterStatements: []
  });
  const request = await createCandidateApplicationApprovalRequest({
    requestId: "approval-e2e-synthetic-002",
    applicationId: "application-e2e-synthetic-002",
    candidateId: CANDIDATE_ID,
    candidatePhoneE164: PHONE,
    applicationPackage: prepared.package,
    displayedPackageText: prepared.renderedText,
    requestedAt: T1,
    expiresAt: EXPIRY
  }, webcrypto);
  const alteredText = prepared.renderedText + "\nAltered after review";
  const rejected = await evaluateCandidateApplicationApproval({
    request,
    applicationPackage: prepared.package,
    displayedPackageText: alteredText,
    reply: { fromPhoneE164: PHONE, text: "approved", receivedAt: T2 },
    asOf: T2
  }, webcrypto);
  assert.equal(rejected.status, "REJECTED");
  assert.equal(rejected.reason, "DISPLAYED_PACKAGE_MISMATCH");
  assert.equal(rejected.liveSubmissionAllowed, false);
});
