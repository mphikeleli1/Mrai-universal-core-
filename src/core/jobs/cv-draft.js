const MAX_ITEMS = 20;
const MAX_NAME = 120;
const MAX_ROLE = 120;
const MAX_DESCRIPTION = 2000;
const MAX_QUALIFICATION = 160;
const MAX_INSTITUTION = 160;
const MAX_SKILL = 160;

function record(value, allowedKeys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !allowedKeys.includes(key))) {
    throw new TypeError(label + " has an invalid shape");
  }
}
function requiredText(value, max, label) {
  if (typeof value !== "string" || value.trim().length === 0 ||
      value.length > max || /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value.trim();
}
function optionalText(value, max, label) {
  if (value === undefined || value === null || value === "") return null;
  return requiredText(value, max, label);
}
function list(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ITEMS) {
    throw new TypeError(label + " must be an array of at most " + MAX_ITEMS + " items");
  }
  return value;
}
function freeze(value) {
  if (Array.isArray(value)) {
    value.forEach(freeze);
    return Object.freeze(value);
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    return Object.freeze(value);
  }
  return value;
}

/**
 * Build a private CV draft from candidate-provided statements.
 *
 * This is a pure preparation helper: it does not persist, log, send, match,
 * approve or submit anything. Candidate statements are kept as stated.
 * Suggested skills are included only after explicit candidate acceptance.
 */
export function buildPrivateCvDraft(input = {}) {
  record(input, ["name", "workHistory", "education", "skills"], "CV input");
  const name = requiredText(input.name, MAX_NAME, "Candidate name");

  const workHistory = list(input.workHistory, "Work history").map((item, index) => {
    record(item, ["role", "description"], "Work history item " + index);
    return {
      role: requiredText(item.role, MAX_ROLE, "Work role"),
      description: requiredText(item.description, MAX_DESCRIPTION, "Work description")
    };
  });

  const education = list(input.education, "Education").map((item, index) => {
    record(item, ["qualification", "institution", "details"], "Education item " + index);
    return {
      qualification: requiredText(item.qualification, MAX_QUALIFICATION, "Qualification"),
      institution: optionalText(item.institution, MAX_INSTITUTION, "Institution"),
      details: optionalText(item.details, MAX_DESCRIPTION, "Education details")
    };
  });

  const skills = list(input.skills, "Skills").flatMap((item, index) => {
    record(item, ["text", "origin", "accepted"], "Skill item " + index);
    const text = requiredText(item.text, MAX_SKILL, "Skill");
    if (item.origin === "candidate") return [{ text, origin: "candidate" }];
    if (item.origin === "suggestion" && item.accepted === true) {
      return [{ text, origin: "candidate_accepted_suggestion" }];
    }
    if (item.origin === "suggestion" && item.accepted === false) return [];
    throw new TypeError("Skill origin or acceptance is invalid at item " + index);
  });

  return freeze({
    version: 1,
    kind: "private_cv_draft",
    status: "AWAITING_CANDIDATE_REVIEW",
    name,
    workHistory,
    education,
    skills,
    delivery: "PRIVATE_ONLY"
  });
}
