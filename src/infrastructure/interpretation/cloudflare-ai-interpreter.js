import outputSchema from "../../core/interpretation/output-schema.json" with { type: "json" };
import { isUsageGate } from "../../core/ports/interpretation.js";
import { assertRealAdapterAllowed, denyAllGate, unmeteredGate } from "./usage-gates.js";

const MODEL_ID = /^[@A-Za-z0-9._:/-]{1,128}$/u;
const ROLE_TO_SLOT = Object.freeze({
  primary: "primary",
  primary_retry: "primary",
  fallback: "fallback"
});

function readModelId(value) {
  return typeof value === "string" && MODEL_ID.test(value) ? value : null;
}

const PROVIDER_ERROR_CODES = new Set([
  "3036","3040","5004","5005","5007","5016","5018","5019","5028","5035"
]);
const PROVIDER_HTTP_STATUSES = new Set([
  400,403,404,405,408,410,413,429,500,502,503,504
]);

function providerFailure(error) {
  const rawCode = error?.code ?? error?.errors?.[0]?.code;
  const directCode = typeof rawCode === "number" && Number.isSafeInteger(rawCode)
    ? String(rawCode)
    : typeof rawCode === "string" && /^\d{1,4}$/u.test(rawCode) ? rawCode : null;
  const message = typeof error?.message === "string" ? error.message
    : typeof error?.errors?.[0]?.message === "string" ? error.errors[0].message : "";
  const messageCode = message.match(/\b(3\d{3}|5\d{3})\b/u)?.[1] ?? null;
  const candidateCode = directCode ?? messageCode;
  const providerCode = candidateCode && /^[35]\d{3}$/u.test(candidateCode) &&
    PROVIDER_ERROR_CODES.has(candidateCode) ? candidateCode : null;
  const diagnosticCode = candidateCode && /^[35]\d{3}$/u.test(candidateCode) ? candidateCode : null;
  let constructorName = "";
  try {
    constructorName = typeof error?.constructor?.name === "string" ? error.constructor.name : "";
  } catch {
    constructorName = "";
  }
  const errorName = ["AiError","TypeError","Error","AbortError"].includes(constructorName) ? constructorName : "other";
  const rawStatus = error?.statusCode ?? error?.status;
  const statusCode = typeof rawStatus === "number" && Number.isInteger(rawStatus) &&
    rawStatus >= 400 && rawStatus <= 599 ? rawStatus : null;
  const reason = statusCode === null
    ? "TRANSPORT"
    : statusCode >= 500 ? "PROVIDER_5XX" : "PROVIDER_4XX";
  const reasonCode = diagnosticCode
    ? "PROVIDER_ERROR_" + diagnosticCode
    : candidateCode
      ? "PROVIDER_ERROR_UNKNOWN"
      : statusCode !== null && PROVIDER_HTTP_STATUSES.has(statusCode)
        ? "PROVIDER_ERROR_HTTP_" + statusCode
        : "PROVIDER_ERROR_UNKNOWN";
  return Object.freeze({
    response: Object.freeze({
      outcome: "error",
      reason,
      reasonCode,
      ...(statusCode === null ? {} : { statusCode })
    }),
    diagnostic: Object.freeze({ diagnosticCode, errorName })
  });
}

function logProviderFailure(diagnostic, response) {
  const code = typeof diagnostic.diagnosticCode === "string" && /^[35]\\d{3}$/u.test(diagnostic.diagnosticCode) ? diagnostic.diagnosticCode : "none";
  const status = Number.isInteger(response.statusCode) && response.statusCode >= 100 && response.statusCode <= 599 ? String(response.statusCode) : "none";
  const name = ["AiError","TypeError","Error","AbortError"].includes(diagnostic.errorName) ? diagnostic.errorName : "other";
  console.warn("AI_RUN_FAILED code=" + code + " status=" + status + " name=" + name);
}

function responseText(result) {
  if (typeof result === "string") return result;
  const choiceContent = result?.choices?.[0]?.message?.content;
  if (typeof choiceContent === "string") return choiceContent;
  if (Array.isArray(choiceContent)) {
    const textParts = choiceContent.filter(part => part && part.type === "text" && typeof part.text === "string");
    if (textParts.length) return textParts.map(part => part.text).join("");
  }
  const value = result?.response ?? result?.output ?? result?.result;
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const nestedChoice = value?.choices?.[0]?.message?.content;
    if (typeof nestedChoice === "string") return nestedChoice;
    return JSON.stringify(value);
  }
  if (result && typeof result === "object" && !Object.hasOwn(result, "success")) {
    return JSON.stringify(result);
  }
  return "";
}

function heldReservationIsBound(usageGate, reservation) {
  if (!reservation || reservation.allowed !== true ||
      reservation.status !== "HELD" || typeof reservation.reservationId !== "string" ||
      !reservation.reservationId) return false;
  let guard;
  try { guard = usageGate.reservationGuard(reservation); } catch { return false; }
  return Boolean(guard && typeof guard.sql === "string" &&
    /usage_reservations/u.test(guard.sql) &&
    /status\s*=\s*'HELD'/iu.test(guard.sql) &&
    Array.isArray(guard.params) && guard.params.includes(reservation.reservationId));
}

export function createCloudflareAiInterpreter({
  env,
  usageGate,
  enforcement = env?.USAGE_ENFORCEMENT
} = {}) {
  assertRealAdapterAllowed({ enforcement });
  if (!isUsageGate(usageGate) || usageGate === denyAllGate || usageGate === unmeteredGate) {
    throw new TypeError("Cloudflare AI requires the enforced D1 UsageGate");
  }

  const primaryModelId = readModelId(env?.AI_PRIMARY_MODEL);
  const fallbackModelId = readModelId(env?.AI_FALLBACK_MODEL);

  return Object.freeze({
    modelId: primaryModelId || "unconfigured",
    async interpret({ prompt, modelRole, maxOutputTokens = 400, reservation } = {}) {
      const slot = ROLE_TO_SLOT[modelRole];
      const modelId = slot === "fallback" ? fallbackModelId : primaryModelId;
      if (!primaryModelId || !fallbackModelId || !modelId ||
          typeof env?.AI?.run !== "function") {
        return Object.freeze({ outcome: "error", reason: "CONFIGURATION", modelId: "unconfigured" });
      }
      if (typeof prompt !== "string" || !prompt ||
          !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 ||
          !slot || !heldReservationIsBound(usageGate, reservation)) {
        return Object.freeze({ outcome: "error", reason: "GATE_DENIED", modelId });
      }

      let result;
      try {
        result = await env.AI.run(modelId, {
          prompt,
          max_completion_tokens: maxOutputTokens,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "mrai_interpretation_v1",
              schema: outputSchema,
              strict: true
            }
          }
        });
      } catch (error) {
        const failure = providerFailure(error);
        logProviderFailure(failure.diagnostic, failure.response);
        return Object.freeze({ ...failure.response, modelId });
      }

      if (result?.success === false) {
        const failure = providerFailure(result);
        logProviderFailure(failure.diagnostic, failure.response);
        return Object.freeze({ ...failure.response, modelId });
      }
      const raw = responseText(result);
      if (!raw.trim()) return Object.freeze({ outcome: "error", reason: "EMPTY", modelId });
      return Object.freeze({ outcome: "ok", raw, modelId });
    }
  });
}
