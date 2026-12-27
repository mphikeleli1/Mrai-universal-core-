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

function providerFailure(error) {
  const statusCode = Number(error?.statusCode ?? error?.status);
  if (Number.isInteger(statusCode) && statusCode >= 500) {
    return Object.freeze({ outcome: "error", reason: "PROVIDER_5XX", statusCode });
  }
  if (Number.isInteger(statusCode) && statusCode >= 400) {
    return Object.freeze({ outcome: "error", reason: "PROVIDER_4XX", statusCode });
  }
  return Object.freeze({ outcome: "error", reason: "TRANSPORT" });
}

function responseText(result) {
  if (typeof result === "string") return result;
  const value = result?.response ?? result?.output ?? result?.result;
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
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
          max_tokens: maxOutputTokens,
          response_format: {
            type: "json_schema",
            json_schema: outputSchema
          }
        });
      } catch (error) {
        return Object.freeze({ ...providerFailure(error), modelId });
      }

      if (result?.success === false) {
        return Object.freeze({ ...providerFailure(result), modelId });
      }
      const raw = responseText(result);
      if (!raw.trim()) return Object.freeze({ outcome: "error", reason: "EMPTY", modelId });
      return Object.freeze({ outcome: "ok", raw, modelId });
    }
  });
}
