import { evaluateVacancyEvidence } from "./vacancy-discovery.js";
import { renderPrivateCvDraft } from "./cv-draft.js";

const MAX_QUESTIONS = 40;
const MAX_ANSWERS = 40;
const MAX_STATEMENT = 2000;
const MAX_NAME = 120;
const MAX_ROLE = 160;
const MAX_EMPLOYER = 160;

function record(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " is invalid");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " is invalid");
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError(label + " has an unexpected field");
  }
}
function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value.trim();
}
function freezeDeep(value) {
  if (Array.isArray(value)) value.forEach(freezeDeep);
  else if (value && typeof value === "object") Object.values(value).forEach(freezeDeep);
  return value && typeof value === "object" ? Object.freeze(value) : value;
}
function validateQuestions(value) {
  if (!Array.isArray(value) || value.length > MAX_QUESTIONS) throw new TypeError("Application questions are invalid");
  const ids = new Set();
  return value.map((q, i) => {
    record(q, ["id", "prompt", "required"], "Question " + i);
    const id = text(q.id, 100, "Question ID");
    if (ids.has(id)) throw new TypeError("Application question IDs must be unique");
    ids.add(id);
    if (typeof q.required !== "boolean") throw new TypeError("Question required flag is invalid");
    return { id, prompt: text(q.prompt, 1000, "Question prompt"), required: q.required };
  });
}
function validateAnswers(value, questions) {
  if (!Array.isArray(value) || value.length > MAX_ANSWERS) throw new TypeError("Candidate answers are invalid");
  const known = new Set(questions.map(q => q.id));
  const seen = new Set();
  const answers = value.map((a, i) => {
    record(a, ["questionId", "answer"], "Candidate answer " + i);
    const questionId = text(a.questionId, 100, "Answer question ID");
    if (!known.has(questionId) || seen.has(questionId)) throw new TypeError("Answer refers to an unknown or duplicate question");
    seen.add(questionId);
    if (typeof a.answer !== "string" || a.answer.length > MAX_STATEMENT ||
        /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(a.answer)) {
      throw new TypeError("Candidate answer is invalid");
    }
    return { questionId, answer: a.answer.trim() };
  });
  return answers;
}

/**
 * Prepare a private application package. Vacancy evidence is re-evaluated at
 * the supplied operation time. CV confirmation must be bound to the exact
 * current rendered CV text. Candidate answers and cover-letter statements
 * are preserved; this helper never invents or embellishes claims.
 */
export function preparePrivateApplicationPackage(input) {
  record(input, [
    "candidateId", "candidateName", "candidateConfirmedCv", "cvDraft", "cvReview",
    "vacancyRecord", "asOf", "applicationQuestions", "candidateAnswers", "coverLetterStatements"
  ], "Application preparation input");

  const candidateId = text(input.candidateId, 100, "Candidate ID");
  const candidateName = text(input.candidateName, MAX_NAME, "Candidate name");
  const cvText = renderPrivateCvDraft(input.cvDraft);
  if (input.cvDraft.name !== candidateName) throw new Error("Application identity must match the confirmed CV name");
  record(input.cvReview, ["status", "response", "reviewedText"], "CV review");
  if (input.candidateConfirmedCv !== true ||
      input.cvReview.status !== "CANDIDATE_CONFIRMED_PRIVATE" ||
      input.cvReview.response !== "confirm_correct" ||
      input.cvReview.reviewedText !== cvText) {
    throw new Error("The exact current CV must be privately confirmed before application preparation");
  }

  const evidence = evaluateVacancyEvidence(input.vacancyRecord, input.asOf);
  if (evidence.status !== "VERIFIED_OPEN" || evidence.canRecommendAsOpen !== true) {
    throw new Error("Vacancy must be rechecked and verified open before application preparation");
  }
  const vacancy = evidence.vacancy;
  if (!vacancy.applicationUrl) throw new Error("A validated official application URL is required");

  const questions = validateQuestions(input.applicationQuestions);
  const answers = validateAnswers(input.candidateAnswers, questions);
  const answerById = new Map(answers.map(a => [a.questionId, a.answer]));
  const missingRequiredQuestions = questions
    .filter(q => q.required && !answerById.get(q.id)?.trim())
    .map(q => q.id);
  const questionResponses = questions.map(q => ({
    questionId: q.id,
    prompt: q.prompt,
    required: q.required,
    answer: answerById.get(q.id) ?? "",
    status: answerById.get(q.id)?.trim() ? "ANSWERED_BY_CANDIDATE" : "MISSING"
  }));

  if (!Array.isArray(input.coverLetterStatements) || input.coverLetterStatements.length > 6) {
    throw new TypeError("Cover-letter statements are invalid");
  }
  const statements = input.coverLetterStatements.map((s, i) => text(s, MAX_STATEMENT, "Cover-letter statement " + i));
  const coverLetterText = [
    "Dear Hiring Team,",
    "",
    "I am applying for the " + vacancy.title + " position at " + vacancy.employer + ".",
    ...statements.flatMap(s => ["", s]),
    "",
    "Kind regards,",
    candidateName
  ].join("\n");

  const pkg = freezeDeep({
    version: 1,
    kind: "private_job_application_package",
    status: "AWAITING_CANDIDATE_PACKAGE_REVIEW",
    candidateId,
    vacancy: {
      id: vacancy.id,
      title: vacancy.title,
      employer: vacancy.employer,
      location: vacancy.location,
      sourceUrl: vacancy.sourceUrl,
      applicationUrl: vacancy.applicationUrl,
      checkedAt: evidence.checkedAt,
      evaluatedAt: evidence.evaluatedAt,
      evidenceStatus: evidence.status
    },
    cv: { text: cvText, status: "CANDIDATE_CONFIRMED_PRIVATE" },
    applicationQuestions: questionResponses,
    missingRequiredQuestions,
    coverLetter: {
      text: coverLetterText,
      source: "CANDIDATE_STATEMENTS_ONLY",
      statements
    },
    submission: "NOT_SUBMITTED",
    delivery: "PRIVATE_ONLY"
  });
  return Object.freeze({ package: pkg, renderedText: renderPrivateApplicationPackage(pkg),
    readyForCandidateReview: true, readyToSubmit: false });
}

/** Render exactly the package that the Core must present for private review. */
export function renderPrivateApplicationPackage(pkg) {
  record(pkg, [
    "version", "kind", "status", "candidateId", "vacancy", "cv", "applicationQuestions",
    "missingRequiredQuestions", "coverLetter", "submission", "delivery"
  ], "Application package");
  if (pkg.version !== 1 || pkg.kind !== "private_job_application_package" ||
      pkg.status !== "AWAITING_CANDIDATE_PACKAGE_REVIEW" ||
      pkg.submission !== "NOT_SUBMITTED" || pkg.delivery !== "PRIVATE_ONLY" ||
      !Array.isArray(pkg.applicationQuestions) || !Array.isArray(pkg.missingRequiredQuestions)) {
    throw new TypeError("Application package is not ready for private review");
  }
  record(pkg.vacancy, ["id", "title", "employer", "location", "sourceUrl", "applicationUrl", "checkedAt", "evaluatedAt", "evidenceStatus"], "Package vacancy");
  record(pkg.cv, ["text", "status"], "Package CV");
  record(pkg.coverLetter, ["text", "source", "statements"], "Package cover letter");
  text(pkg.candidateId, 100, "Package candidate ID");
  for (const [key, max] of [["id",120],["title",200],["employer",MAX_EMPLOYER],["location",160],["sourceUrl",2048],["applicationUrl",2048],["checkedAt",40],["evaluatedAt",40]]) {
    text(pkg.vacancy[key], max, "Package vacancy " + key);
  }
  if (typeof pkg.cv.text !== "string" || pkg.cv.status !== "CANDIDATE_CONFIRMED_PRIVATE" ||
      typeof pkg.coverLetter.text !== "string" || !Array.isArray(pkg.coverLetter.statements) ||
      pkg.coverLetter.statements.length > 6 ||
      pkg.coverLetter.source !== "CANDIDATE_STATEMENTS_ONLY" ||
      pkg.vacancy.evidenceStatus !== "VERIFIED_OPEN") throw new TypeError("Application package contains unapproved material");
  for (const statement of pkg.coverLetter.statements) text(statement, MAX_STATEMENT, "Cover-letter statement");
  const lines = [
    "PRIVATE APPLICATION PACKAGE — NOT SUBMITTED",
    pkg.vacancy.title + " — " + pkg.vacancy.employer,
    "Location: " + pkg.vacancy.location,
    "Application page: " + pkg.vacancy.applicationUrl,
    "Vacancy checked: " + pkg.vacancy.checkedAt,
    "",
    "CONFIRMED CV",
    pkg.cv.text,
    "",
    "APPLICATION QUESTIONS"
  ];
  for (const q of pkg.applicationQuestions) {
    record(q, ["questionId", "prompt", "required", "answer", "status"], "Package question");
    text(q.questionId, 100, "Package question ID");
    text(q.prompt, 1000, "Package question prompt");
    if (typeof q.required !== "boolean" || typeof q.answer !== "string" ||
        !["ANSWERED_BY_CANDIDATE", "MISSING"].includes(q.status) ||
        (q.status === "MISSING" && q.answer !== "") ||
        (q.status === "ANSWERED_BY_CANDIDATE" && !q.answer.trim())) throw new TypeError("Package question response is invalid");
    lines.push(q.prompt, q.answer ? q.answer : "[NOT ANSWERED]", "Status: " + q.status, "");
  }
  lines.push("MISSING REQUIRED ANSWERS: " +
    (pkg.missingRequiredQuestions.length ? pkg.missingRequiredQuestions.join(", ") : "None"),
    "", "COVER LETTER DRAFT", pkg.coverLetter.text, "",
    "This package is private. Nothing has been sent or submitted.");
  return lines.join("\n");
}

/**
 * Bind the candidate's explicit review response to the exact package text
 * successfully presented by the Core. Confirmation is not submission consent.
 */
export function evaluateApplicationPackageReview(pkg, response, displayedText) {
  const currentText = renderPrivateApplicationPackage(pkg);
  if (typeof displayedText !== "string" || displayedText !== currentText) {
    throw new Error("Displayed application package does not match the current package");
  }
  if (response !== "confirm_correct" && response !== "request_changes") {
    throw new TypeError("Application package review response is invalid");
  }
  return Object.freeze({
    status: response === "confirm_correct" ? "CANDIDATE_CONFIRMED_PRIVATE" : "CHANGES_REQUESTED",
    response,
    reviewedText: displayedText,
    submission: "NOT_SUBMITTED",
    requiresSeparateSubmissionApproval: true
  });
}
