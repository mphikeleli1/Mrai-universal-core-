const QUESTION_SET = Object.freeze([
  Object.freeze({ id: "introduction", title: "Tell me about yourself", prompt: "Give a short introduction focused on experience, strengths and the role you want." }),
  Object.freeze({ id: "motivation", title: "Why do you want this role?", prompt: "Explain what interests you about the work and why this role is a sensible next step." }),
  Object.freeze({ id: "experience", title: "What relevant experience do you have?", prompt: "Use a real example. State what the situation required, what you did and what happened." }),
  Object.freeze({ id: "strengths", title: "What are your strengths?", prompt: "Choose strengths you can support with a real example." }),
  Object.freeze({ id: "challenge", title: "Tell me about a challenge", prompt: "Describe a real challenge, the action you took and what you learned." }),
  Object.freeze({ id: "teamwork", title: "How do you work with others?", prompt: "Give a specific example of communication, cooperation or resolving a disagreement." }),
  Object.freeze({ id: "pressure", title: "How do you handle pressure?", prompt: "Describe a real situation and the practical steps you took." }),
  Object.freeze({ id: "questions", title: "What would you like to ask the interviewer?", prompt: "Prepare useful questions about the role, expectations, team and next steps." })
]);
const STATUSES = Object.freeze(["NOT_STARTED", "ACTIVE", "PAUSED", "COMPLETED"]);
const MAX_ANSWER = 3000;
const MAX_ROLE = 160;
const MAX_CONTEXT = 500;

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
function assertJourney(journey) {
  plainRecord(journey, ["version", "status", "role", "interviewFormat", "context", "answers"], "Interview journey");
  if (journey.version !== 1 || !STATUSES.includes(journey.status) ||
      !(journey.role === null || typeof journey.role === "string") ||
      !["in_person", "phone", "video", "unknown", null].includes(journey.interviewFormat) ||
      !(journey.context === null || typeof journey.context === "string") ||
      !journey.answers || typeof journey.answers !== "object" || Array.isArray(journey.answers)) {
    throw new TypeError("Interview journey has an invalid state");
  }
  plainRecord(journey.answers, QUESTION_SET.map(q => q.id), "Interview answers");
  for (const q of QUESTION_SET) {
    const entry = journey.answers[q.id];
    if (entry === undefined) continue;
    plainRecord(entry, ["response", "attempts", "status"], "Interview answer");
    if (typeof entry.response !== "string" || entry.response.length > MAX_ANSWER ||
        !Array.isArray(entry.attempts) || !["READY", "PRACTISED", "SKIPPED"].includes(entry.status)) {
      throw new TypeError("Interview answer is invalid");
    }
    if (entry.attempts.length > 10 || entry.attempts.some(a => typeof a !== "string" || a.length > MAX_ANSWER)) {
      throw new TypeError("Interview attempts are invalid");
    }
    if (entry.status === "SKIPPED" && (entry.response !== "" || entry.attempts.length !== 0)) {
      throw new TypeError("Skipped answer contains response data");
    }
    if (entry.status === "PRACTISED" && !entry.response) throw new TypeError("Practised answer is empty");
  }
  if (journey.status === "NOT_STARTED" && (journey.role !== null || journey.interviewFormat !== null || journey.context !== null ||
      Object.keys(journey.answers).length !== 0)) throw new TypeError("Unstarted interview journey contains setup data");
  if (journey.status !== "NOT_STARTED" && !journey.role) throw new TypeError("Interview role is missing");
  if (journey.status === "COMPLETED" && QUESTION_SET.some(q => !journey.answers[q.id] || !["PRACTISED", "SKIPPED"].includes(journey.answers[q.id].status))) {
    throw new TypeError("Interview journey is not complete");
  }
  return journey;
}
function requireStatus(journey, status) {
  assertJourney(journey);
  if (journey.status !== status) throw new Error("Interview journey must be " + status);
}
function copy(journey, changes) { return freezeDeep({ ...journey, ...changes }); }

export function getInterviewQuestionSet() {
  return QUESTION_SET.map(q => ({ ...q }));
}
export function createInterviewPreparationJourney() {
  return freezeDeep({ version: 1, status: "NOT_STARTED", role: null, interviewFormat: null, context: null, answers: {} });
}
export function startInterviewPreparationJourney(journey, setup) {
  requireStatus(journey, "NOT_STARTED");
  plainRecord(setup, ["role", "interviewFormat", "context"], "Interview setup");
  const interviewFormat = setup.interviewFormat ?? "unknown";
  if (!["in_person", "phone", "video", "unknown"].includes(interviewFormat)) throw new TypeError("Interview format is invalid");
  return copy(journey, {
    status: "ACTIVE",
    role: text(setup.role, MAX_ROLE, "Target role"),
    interviewFormat,
    context: setup.context == null || setup.context === "" ? null : text(setup.context, MAX_CONTEXT, "Interview context")
  });
}
export function pauseInterviewPreparationJourney(journey) {
  requireStatus(journey, "ACTIVE");
  return copy(journey, { status: "PAUSED" });
}
export function resumeInterviewPreparationJourney(journey) {
  requireStatus(journey, "PAUSED");
  return copy(journey, { status: "ACTIVE" });
}
function question(id) {
  const found = QUESTION_SET.find(q => q.id === id);
  if (!found) throw new TypeError("Interview question is invalid");
  return found;
}
export function recordInterviewAnswer(journey, questionId, response) {
  requireStatus(journey, "ACTIVE");
  question(questionId);
  const answer = text(response, MAX_ANSWER, "Interview answer");
  if (journey.answers[questionId]) {
    throw new Error("An answer already exists; use reviseInterviewAnswer or reopen the skipped question");
  }
  return copy(journey, { answers: { ...journey.answers, [questionId]: { response: answer, attempts: [], status: "READY" } } });
}
export function reviseInterviewAnswer(journey, questionId, revisedResponse) {
  requireStatus(journey, "ACTIVE");
  question(questionId);
  const current = journey.answers[questionId];
  if (!current || current.status === "SKIPPED") throw new Error("An existing answer is required before revision");
  if (current.attempts.length >= 10) throw new Error("Interview answer revision limit reached");
  const revised = text(revisedResponse, MAX_ANSWER, "Revised interview answer");
  return copy(journey, { answers: { ...journey.answers, [questionId]: {
    response: revised, attempts: [...current.attempts, current.response], status: "READY"
  } } });
}
export function markInterviewAnswerPractised(journey, questionId) {
  requireStatus(journey, "ACTIVE");
  question(questionId);
  const current = journey.answers[questionId];
  if (!current || !current.response) throw new Error("Record an answer before marking it practised");
  return copy(journey, { answers: { ...journey.answers, [questionId]: { ...current, status: "PRACTISED" } } });
}
export function skipInterviewQuestion(journey, questionId) {
  requireStatus(journey, "ACTIVE");
  question(questionId);
  if (journey.answers[questionId]?.status === "PRACTISED") throw new Error("A practised question cannot be skipped");
  return copy(journey, { answers: { ...journey.answers, [questionId]: { response: "", attempts: [], status: "SKIPPED" } } });
}
export function reopenInterviewQuestion(journey, questionId) {
  requireStatus(journey, "ACTIVE");
  question(questionId);
  const current = journey.answers[questionId];
  if (!current || current.status !== "SKIPPED") throw new Error("Only a skipped question can be reopened");
  const answers = { ...journey.answers };
  delete answers[questionId];
  return copy(journey, { answers });
}
export function getInterviewPreparationProgress(journey) {
  assertJourney(journey);
  const practised = QUESTION_SET.filter(q => journey.answers[q.id]?.status === "PRACTISED").length;
  const skipped = QUESTION_SET.filter(q => journey.answers[q.id]?.status === "SKIPPED").length;
  return Object.freeze({ total: QUESTION_SET.length, practised, skipped, remaining: QUESTION_SET.length - practised - skipped });
}
export function completeInterviewPreparationJourney(journey) {
  requireStatus(journey, "ACTIVE");
  if (QUESTION_SET.some(q => !journey.answers[q.id] || !["PRACTISED", "SKIPPED"].includes(journey.answers[q.id].status))) {
    throw new Error("Every interview question must be practised or explicitly skipped");
  }
  return copy(journey, { status: "COMPLETED" });
}
export function buildInterviewPracticeGuide(journey) {
  assertJourney(journey);
  if (journey.status !== "COMPLETED") throw new Error("Interview journey must be COMPLETED");
  return freezeDeep({
    role: journey.role,
    interviewFormat: journey.interviewFormat,
    context: journey.context,
    questions: QUESTION_SET.map(q => ({
      id: q.id, title: q.title, prompt: q.prompt,
      response: journey.answers[q.id].response,
      status: journey.answers[q.id].status,
      previousAttempts: journey.answers[q.id].attempts.slice()
    })),
    guidance: [
      "Use real examples. Do not invent qualifications, experience or results.",
      "For experience and challenge questions, explain the situation, your action and the outcome.",
      "Keep answers clear and focused; practise saying them naturally rather than memorising a script.",
      "If you do not know an answer, be honest and explain how you would find out."
    ],
    delivery: "PRIVATE_PRACTICE_ONLY"
  });
}
