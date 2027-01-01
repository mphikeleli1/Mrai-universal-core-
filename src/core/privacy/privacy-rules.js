import { PRIVACY_TEXT } from "../messages/message-catalogue.js";

// Privacy commands a person can send in their own words. These are matched by plain rules,
// never by the AI. "Delete my name" is a different request and stays with the name commands.
export const PRIVACY_MESSAGES = PRIVACY_TEXT;

export const CODE_LENGTH = 6;
export const CODE_MINUTES = 10;
export const CODE_TTL_MS = CODE_MINUTES * 60 * 1000;
export const MAX_WRONG_CODES = 3;
// If the goodbye message is still stuck in the queue after this long, erasure goes ahead anyway.
export const FAREWELL_WAIT_MS = 15 * 60 * 1000;
export const ERASURE_SCOPE = "all_content";

const MAX_COMMAND_LENGTH = 200;

const DELETE_DATA = /\b(?:delete|erase|remove|wipe|forget)\b[^.?!]{0,25}\b(?:my|all|me)\b[^.?!]{0,25}\b(?:data|information|info|messages|chats?|history|details|account|profile)\b/iu;
const DELETE_EVERYTHING = /\b(?:delete|erase|wipe)\s+(?:everything|me)\b/iu;
const DATA_DELETED = /\bmy\s+(?:personal\s+)?(?:data|information|info)\b[^.?!]{0,20}\b(?:deleted|erased|removed)\b/iu;
const SEE_KEPT = /\bwhat\b[^.?!]{0,30}\b(?:do you|have you|you)\b[^.?!]{0,20}\b(?:keep|store|stored|know|have|hold|saved)\b[^.?!]{0,25}\b(?:about me|on me|of mine)\b/iu;
const SEE_MY_DATA = /\b(?:show|see|view|send|give)\s+(?:me\s+)?(?:all\s+)?my\s+(?:personal\s+)?(?:data|information|info)\b/iu;
const WHAT_DATA = /\bwhat\s+(?:personal\s+)?(?:data|information)\b[^.?!]{0,30}\b(?:about|on)\s+me\b/iu;
const DELETE_CODE = /^\s*delete\s+(\d{6})\s*[.!]?\s*$/iu;

function usable(text) {
  return typeof text === "string" && text.length > 0 && text.length <= MAX_COMMAND_LENGTH;
}

export function parseDeleteCode(text) {
  if (!usable(text)) return null;
  const match = DELETE_CODE.exec(text);
  return match ? match[1] : null;
}

export function isDeleteDataRequest(text) {
  if (!usable(text) || parseDeleteCode(text)) return false;
  return DELETE_DATA.test(text) || DELETE_EVERYTHING.test(text) || DATA_DELETED.test(text);
}

export function isSeeDataRequest(text) {
  if (!usable(text)) return false;
  return SEE_KEPT.test(text) || SEE_MY_DATA.test(text) || WHAT_DATA.test(text);
}

// The code is only valid for this person, this scope and this expiry time.
export function codeBinding({ confirmationId, subjectUserId, expiresAt, code }) {
  return JSON.stringify([confirmationId, subjectUserId, ERASURE_SCOPE, expiresAt, code]);
}

const MONTHS = Object.freeze([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]);
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

// "26 December 2026" in South African time, from a UTC timestamp. Returns null if unreadable.
export function formatDaySast(isoUtc) {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return null;
  const local = new Date(ms + SAST_OFFSET_MS);
  return local.getUTCDate() + " " + MONTHS[local.getUTCMonth()] + " " + local.getUTCFullYear();
}
