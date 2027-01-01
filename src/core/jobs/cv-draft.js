const MAX_ITEMS = 20;
const MAX_NAME = 120;
const MAX_ROLE = 120;
const MAX_DESCRIPTION = 2000;
const MAX_QUALIFICATION = 160;
const MAX_INSTITUTION = 160;
const MAX_SKILL = 160;

function record(value, allowedKeys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " has an invalid shape");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " has an invalid shape");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowedKeys.includes(key) ||
        !descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError(label + " has an invalid shape");
    }
  }
}
function requiredText(value, max, label) {
  if (typeof value !== "string" || value.trim().length === 0 ||
      value.length > max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) {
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
  const values = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError(label + " must contain only dense data items");
    }
    values.push(descriptor.value);
  }
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError(label + " must not contain extra array properties");
  }
  return values;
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
 *
 * Trust boundary: callers must pass fresh, trusted in-process data objects
 * constructed by the deterministic Core from validated/decoded input. This
 * helper is not a sandbox for hostile JavaScript objects. JavaScript provides
 * no reliable, side-effect-free way to detect Proxy objects; do not pass
 * caller-controlled objects, proxies, or objects with executable traps here.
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


/**
 * Render a private draft as plain text for candidate review.
 * The renderer does not create a file, persist content or send a message.
 */
export function renderPrivateCvDraft(draft) {
  record(draft, ["version", "kind", "status", "name", "workHistory", "education", "skills", "delivery"], "CV draft");
  if (draft.version !== 1 || draft.kind !== "private_cv_draft" ||
      draft.status !== "AWAITING_CANDIDATE_REVIEW" || draft.delivery !== "PRIVATE_ONLY" ||
      !Array.isArray(draft.workHistory) || draft.workHistory.length > MAX_ITEMS ||
      !Array.isArray(draft.education) || draft.education.length > MAX_ITEMS ||
      !Array.isArray(draft.skills) || draft.skills.length > MAX_ITEMS) {
    throw new TypeError("CV draft is not ready for private review");
  }
  const lines = [requiredText(draft.name, MAX_NAME, "Candidate name")];
  if (draft.workHistory.length) {
    lines.push("", "WORK EXPERIENCE");
    for (const item of draft.workHistory) {
      record(item, ["role", "description"], "Work history item");
      lines.push("", requiredText(item.role, MAX_ROLE, "Work role"),
        requiredText(item.description, MAX_DESCRIPTION, "Work description"));
    }
  }
  if (draft.education.length) {
    lines.push("", "EDUCATION");
    for (const item of draft.education) {
      record(item, ["qualification", "institution", "details"], "Education item");
      const qualification = requiredText(item.qualification, MAX_QUALIFICATION, "Qualification");
      const institution = optionalText(item.institution, MAX_INSTITUTION, "Institution");
      const details = optionalText(item.details, MAX_DESCRIPTION, "Education details");
      lines.push("", institution ? qualification + " — " + institution : qualification);
      if (details) lines.push(details);
    }
  }
  if (draft.skills.length) {
    lines.push("", "SKILLS");
    for (const item of draft.skills) {
      record(item, ["text", "origin"], "Skill item");
      if (item.origin !== "candidate" && item.origin !== "candidate_accepted_suggestion") {
        throw new TypeError("CV draft contains an unaccepted skill");
      }
      lines.push("• " + requiredText(item.text, MAX_SKILL, "Skill"));
    }
  }
  lines.push("", "PRIVATE DRAFT — PLEASE CHECK THAT EVERYTHING IS CORRECT.");
  return lines.join("\n");
}
