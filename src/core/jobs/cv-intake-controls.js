import { getNextCvIntakeStep } from "./cv-intake.js";

const SECTIONS = Object.freeze({
  workHistory: Object.freeze(["role", "description"]),
  education: Object.freeze(["qualification", "institution", "details"]),
  skills: Object.freeze(["text", "origin", "accepted"])
});
const LIMITS = Object.freeze({
  name: 120, role: 120, description: 2000, qualification: 160,
  institution: 160, details: 2000, text: 160
});
const INVALID_TEXT = /[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u200b\\ufeff]/u;

function record(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " has an invalid shape");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " has an invalid shape");
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !keys.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError(label + " has an invalid shape");
  }
}
function requiredText(value, max, label) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max || INVALID_TEXT.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value.trim();
}
function optionalText(value, max, label) {
  if (value === undefined || value === null || value === "") return null;
  return requiredText(value, max, label);
}
function copyAnswer(section, item) {
  record(item, SECTIONS[section], section + " answer");
  if (section === "workHistory") return {
    role: requiredText(item.role, LIMITS.role, "Work role"),
    description: requiredText(item.description, LIMITS.description, "Work description")
  };
  if (section === "education") return {
    qualification: requiredText(item.qualification, LIMITS.qualification, "Qualification"),
    institution: optionalText(item.institution, LIMITS.institution, "Institution"),
    details: optionalText(item.details, LIMITS.details, "Education details")
  };
  const text = requiredText(item.text, LIMITS.text, "Skill");
  if (item.origin === "candidate" && item.accepted === undefined) return { text, origin: "candidate" };
  if (item.origin === "suggestion" && item.accepted === true) {
    return { text, origin: "suggestion", accepted: true };
  }
  if (item.origin === "suggestion" && item.accepted === false) {
    return { text, origin: "suggestion", accepted: false };
  }
  throw new TypeError("Skill origin or acceptance is invalid");
}
function copySession(session) {
  record(session, ["version", "status", "started", "answers", "progress"], "CV intake session");
  if (session.version !== 1 || !["ACTIVE", "PAUSED"].includes(session.status) || typeof session.started !== "boolean") {
    throw new TypeError("CV intake session has an invalid state");
  }
  record(session.answers, ["name", "workHistory", "education", "skills"], "CV answers");
  record(session.progress, ["nameProvided", "workHistoryComplete", "educationComplete", "skillsComplete"], "CV progress");
  for (const key of ["nameProvided", "workHistoryComplete", "educationComplete", "skillsComplete"]) {
    if (typeof session.progress[key] !== "boolean") throw new TypeError("CV progress has an invalid shape");
  }
  getNextCvIntakeStep(session.progress);
  const name = session.answers.name === null ? null : requiredText(session.answers.name, LIMITS.name, "Candidate name");
  const answers = { name, workHistory: [], education: [], skills: [] };
  for (const section of Object.keys(SECTIONS)) {
    const items = session.answers[section];
    if (!Array.isArray(items) || items.length > 20 || Reflect.ownKeys(items).length !== items.length + 1) {
      throw new TypeError(section + " answers are invalid");
    }
    for (let i = 0; i < items.length; i += 1) {
      const d = Object.getOwnPropertyDescriptor(items, String(i));
      if (!d || !d.enumerable || !Object.prototype.hasOwnProperty.call(d, "value")) {
        throw new TypeError(section + " answers are invalid");
      }
      answers[section].push(copyAnswer(section, d.value));
    }
  }
  return { version: 1, status: session.status, started: session.started, answers, progress: { ...session.progress } };
}
function freeze(value) {
  if (Array.isArray(value)) { value.forEach(freeze); return Object.freeze(value); }
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); return Object.freeze(value); }
  return value;
}
function result(session) { return freeze(session); }
function active(session) {
  if (session.status !== "ACTIVE" || !session.started) throw new Error("CV intake session is not active");
}

export function createCvIntakeSession() {
  return result({
    version: 1, status: "ACTIVE", started: false,
    answers: { name: null, workHistory: [], education: [], skills: [] },
    progress: { nameProvided: false, workHistoryComplete: false, educationComplete: false, skillsComplete: false }
  });
}

/** The first journey stage is an explanation step; wording remains Core/catalogue-owned. */
export function getNextCvIntakeJourneyStep(session) {
  const copy = copySession(session);
  if (!copy.started) return "start";
  if (copy.status === "PAUSED") return "paused";
  return getNextCvIntakeStep(copy.progress);
}
export function startCvIntakeSession(session) {
  const copy = copySession(session);
  if (copy.status !== "ACTIVE" || copy.started) throw new Error("CV intake cannot be started in this state");
  copy.started = true;
  return result(copy);
}
export function pauseCvIntakeSession(session) {
  const copy = copySession(session); active(copy);
  copy.status = "PAUSED";
  return result(copy);
}
export function resumeCvIntakeSession(session) {
  const copy = copySession(session);
  if (copy.status !== "PAUSED") throw new Error("CV intake session is not paused");
  copy.status = "ACTIVE";
  return result(copy);
}

/** Replace one complete candidate answer; this never marks its section complete. */
export function changeCvIntakeAnswer(session, section, index, answer) {
  const copy = copySession(session); active(copy);
  if (section === "name") {
    if (index !== null) throw new TypeError("CV answer location is invalid");
    copy.answers.name = requiredText(answer, LIMITS.name, "Candidate name");
    copy.progress.nameProvided = true;
    return result(copy);
  }
  if (!Object.prototype.hasOwnProperty.call(SECTIONS, section) || !Number.isInteger(index) ||
      index < 0 || index > copy.answers[section].length || index >= 20) throw new TypeError("CV answer location is invalid");
  const replacement = copyAnswer(section, answer);
  if (index === copy.answers[section].length) copy.answers[section].push(replacement);
  else copy.answers[section][index] = replacement;
  const flag = { workHistory: "workHistoryComplete", education: "educationComplete", skills: "skillsComplete" }[section];
  copy.progress[flag] = false;
  return result(copy);
}

/** Deletion remains available while paused; it reopens the affected section. */
export function deleteCvIntakeAnswer(session, section, index = null) {
  const copy = copySession(session);
  if (section === "name" && index === null) {
    copy.answers.name = null;
    copy.progress.nameProvided = false;
    return result(copy);
  }
  if (!Object.prototype.hasOwnProperty.call(SECTIONS, section) || !Number.isInteger(index) ||
      index < 0 || index >= copy.answers[section].length) throw new TypeError("CV answer location is invalid");
  copy.answers[section].splice(index, 1);
  const flag = { workHistory: "workHistoryComplete", education: "educationComplete", skills: "skillsComplete" }[section];
  copy.progress[flag] = false;
  return result(copy);
}
export function setCvIntakeSectionComplete(session, section, complete) {
  const copy = copySession(session); active(copy);
  const flags = { workHistory: "workHistoryComplete", education: "educationComplete", skills: "skillsComplete" };
  if (!Object.prototype.hasOwnProperty.call(flags, section) || typeof complete !== "boolean") {
    throw new TypeError("CV section completion is invalid");
  }
  copy.progress[flags[section]] = complete;
  return result(copy);
}
export function isCvIntakeReadyForReview(session) {
  const copy = copySession(session);
  return copy.status === "ACTIVE" && copy.started && getNextCvIntakeStep(copy.progress) === "review";
}
