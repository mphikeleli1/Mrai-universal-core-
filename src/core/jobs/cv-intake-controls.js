import { getNextCvIntakeStep } from "./cv-intake.js";

const SECTIONS = Object.freeze({
  workHistory: Object.freeze(["role", "description"]),
  education: Object.freeze(["qualification", "institution", "details"]),
  skills: Object.freeze(["text", "origin", "accepted"])
});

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
function freeze(value) {
  if (Array.isArray(value)) { value.forEach(freeze); return Object.freeze(value); }
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); return Object.freeze(value); }
  return value;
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
  const answers = { name: session.answers.name, workHistory: [], education: [], skills: [] };
  if (answers.name !== null && typeof answers.name !== "string") throw new TypeError("CV name answer is invalid");
  for (const section of Object.keys(SECTIONS)) {
    const items = session.answers[section];
    if (!Array.isArray(items) || items.length > 20 || Reflect.ownKeys(items).length !== items.length + 1) {
      throw new TypeError(section + " answers are invalid");
    }
    for (let i = 0; i < items.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(items, String(i));
      if (!descriptor || !descriptor.enumerable ||
          !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new TypeError(section + " answers are invalid");
      }
      const item = descriptor.value;
      record(item, SECTIONS[section], section + " answer");
      answers[section].push({ ...item });
    }
  }
  return {
    version: 1, status: session.status, started: session.started, answers,
    progress: { ...session.progress }
  };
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
    if (index !== null || typeof answer !== "string" || answer.trim().length === 0 || answer.length > 120) {
      throw new TypeError("CV name answer is invalid");
    }
    copy.answers.name = answer;
    copy.progress.nameProvided = true;
    return result(copy);
  }
  if (!Object.prototype.hasOwnProperty.call(SECTIONS, section) || !Number.isInteger(index) ||
      index < 0 || index > copy.answers[section].length || index >= 20) throw new TypeError("CV answer location is invalid");
  record(answer, SECTIONS[section], section + " answer");
  const replacement = { ...answer };
  if (index === copy.answers[section].length) copy.answers[section].push(replacement);
  else copy.answers[section][index] = replacement;
  const flag = { workHistory: "workHistoryComplete", education: "educationComplete", skills: "skillsComplete" }[section];
  copy.progress[flag] = false;
  return result(copy);
}

/** Delete one candidate answer. Deleting any answer reopens its section. */
export function deleteCvIntakeAnswer(session, section, index = null) {
  const copy = copySession(session); active(copy);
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

/** Only an explicit Core-owned completion decision can complete a section. */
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
