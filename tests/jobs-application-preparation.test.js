import test from "node:test";
import assert from "node:assert/strict";
import {
  preparePrivateApplicationPackage,
  renderPrivateApplicationPackage,
  evaluateApplicationPackageReview
} from "../src/core/jobs/application-preparation.js";
import { buildPrivateCvDraft, renderPrivateCvDraft } from "../src/core/jobs/cv-draft.js";
import { evaluatePrivateCvReviewResponse } from "../src/core/jobs/cv-review-decision.js";

const asOf = "2027-01-01T12:00:00Z";
function cvDraft() {
  return buildPrivateCvDraft({
    name: "Synthetic Candidate",
    workHistory: [{ role: "Store assistant", description: "Handled stock and customers." }],
    education: [{ qualification: "Grade 12" }],
    skills: [{ text: "Customer service", origin: "candidate" }]
  });
}
function vacancy(overrides = {}) {
  return {
    id: "vacancy-synthetic-018",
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
function input(overrides = {}) {
  const draft = cvDraft();
  const cvReview = evaluatePrivateCvReviewResponse(draft, "confirm_correct", [
    "Synthetic Candidate", "", "Store assistant", "Handled stock and customers.",
    "", "Grade 12", "", "Customer service"
  ].join("\n"));
  return {
    candidateId: "candidate-synthetic-018",
    candidateName: "Synthetic Candidate",
    candidateConfirmedCv: true,
    cvDraft: draft,
    cvReview,
    vacancyRecord: vacancy(),
    asOf,
    applicationQuestions: [
      { id: "availability", prompt: "When can you start?", required: true },
      { id: "experience", prompt: "Describe relevant experience.", required: true },
      { id: "optional", prompt: "Anything else?", required: false }
    ],
    candidateAnswers: [
      { questionId: "availability", answer: "I can start after two weeks' notice." },
      { questionId: "experience", answer: "I have worked as a store assistant." }
    ],
    coverLetterStatements: ["I enjoy helping customers and keeping stock organised."],
    ...overrides
  };
}

test("prepares a private package from confirmed CV, freshly verified vacancy and candidate words", () => {
  const result = preparePrivateApplicationPackage(input());
  assert.equal(result.package.status, "AWAITING_CANDIDATE_PACKAGE_REVIEW");
  assert.equal(result.package.vacancy.evidenceStatus, "VERIFIED_OPEN");
  assert.equal(result.package.submission, "NOT_SUBMITTED");
  assert.equal(result.package.delivery, "PRIVATE_ONLY");
  assert.equal(result.package.coverLetter.statements[0], "I enjoy helping customers and keeping stock organised.");
  assert.equal(result.readyForCandidateReview, true);
  assert.equal(result.readyToSubmit, false);
  assert.match(result.renderedText, /PRIVATE APPLICATION PACKAGE — NOT SUBMITTED/u);
});

test("marks unanswered required questions without inventing answers", () => {
  const result = preparePrivateApplicationPackage(input({ candidateAnswers: [
    { questionId: "availability", answer: "After two weeks." }
  ] }));
  assert.deepEqual(result.package.missingRequiredQuestions, ["experience"]);
  assert.equal(result.package.applicationQuestions[1].answer, "");
  assert.equal(result.package.applicationQuestions[1].status, "MISSING");
  assert.match(result.renderedText, /\[NOT ANSWERED\]/u);
});

test("rejects CV not explicitly confirmed", () => {
  assert.throws(() => preparePrivateApplicationPackage(input({ candidateConfirmedCv: false })), /exact current CV/u);
});

test("rejects an application identity that differs from the confirmed CV", () => {
  assert.throws(() => preparePrivateApplicationPackage(input({ candidateName: "Different Synthetic Name" })), /identity must match/u);
});

test("rejects CV confirmation bound to different or stale text", () => {
  const bad = { status: "CANDIDATE_CONFIRMED_PRIVATE", response: "confirm_correct", reviewedText: "old CV" };
  assert.throws(() => preparePrivateApplicationPackage(input({ cvReview: bad })), /exact current CV/u);
});

test("rejects vacancy that is stale, closed, expired, suspicious or unverified", () => {
  for (const patch of [
    { checkedAt: "2026-12-31T11:00:00Z" },
    { listingStatus: "CLOSED" },
    { closingAt: "2026-01-01T00:00:00Z" },
    { feeRequired: true },
    { sensitiveCredentialsRequested: true },
    { authorityConfirmed: false }
  ]) {
    assert.throws(() => preparePrivateApplicationPackage(input({ vacancyRecord: vacancy(patch) })), /rechecked and verified open/u);
  }
});

test("rejects vacancy without an official application URL", () => {
  assert.throws(() => preparePrivateApplicationPackage(input({ vacancyRecord: vacancy({ applicationUrl: null }) })), /official application URL/u);
});

test("rejects duplicate and unknown question answers", () => {
  const duplicate = [
    { questionId: "availability", answer: "One" },
    { questionId: "availability", answer: "Two" }
  ];
  assert.throws(() => preparePrivateApplicationPackage(input({ candidateAnswers: duplicate })), /unknown or duplicate/u);
  assert.throws(() => preparePrivateApplicationPackage(input({ candidateAnswers: [
    { questionId: "made-up", answer: "Answer" }
  ] })), /unknown or duplicate/u);
});

test("rejects duplicate question identifiers and unexpected answer fields", () => {
  assert.throws(() => preparePrivateApplicationPackage(input({ applicationQuestions: [
    { id: "q", prompt: "One?", required: true }, { id: "q", prompt: "Two?", required: false }
  ] })), /unique/u);
  assert.throws(() => preparePrivateApplicationPackage(input({ candidateAnswers: [
    { questionId: "availability", answer: "Tomorrow", employerRecommendation: "Hire me" }
  ] })), /unexpected field/u);
});

test("cover letter is composed only from candidate-supplied statements", () => {
  const result = preparePrivateApplicationPackage(input({ coverLetterStatements: [
    "I have customer service experience."
  ] }));
  assert.match(result.package.coverLetter.text, /I have customer service experience\./u);
  assert.doesNotMatch(result.package.coverLetter.text, /expert|degree|manager/iu);
});

test("review response is bound to exact rendered package and never submits", () => {
  const result = preparePrivateApplicationPackage(input());
  const review = evaluateApplicationPackageReview(result.package, "confirm_correct", result.renderedText);
  assert.equal(review.status, "CANDIDATE_CONFIRMED_PRIVATE");
  assert.equal(review.submission, "NOT_SUBMITTED");
  assert.equal(review.requiresSeparateSubmissionApproval, true);
  assert.throws(() => evaluateApplicationPackageReview(result.package, "confirm_correct", result.renderedText + " altered"), /does not match/u);
  assert.equal(evaluateApplicationPackageReview(result.package, "request_changes", result.renderedText).status, "CHANGES_REQUESTED");
});

test("renderer rejects changed package status and unexpected fields", () => {
  const pkg = preparePrivateApplicationPackage(input()).package;
  assert.throws(() => renderPrivateApplicationPackage({ ...pkg, submission: "SUBMITTED" }), /not ready/u);
  assert.throws(() => renderPrivateApplicationPackage({ ...pkg, aiGeneratedRecommendation: "hire" }), /unexpected field/u);
});
