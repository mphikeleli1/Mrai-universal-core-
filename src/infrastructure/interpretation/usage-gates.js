import { isUsageGate } from "../../core/ports/interpretation.js";

export const denyAllGate = Object.freeze({
  async reserve() { return Object.freeze({ allowed: false, reason: "GATE_DENIED" }); },
  prepareCommit() { return []; },
  prepareRelease() { return []; }
});

export const unmeteredGate = Object.freeze({
  async reserve({ jobId, generation }) {
    return Object.freeze({ allowed: true, reservationId: "unmetered:" + jobId + ":" + generation, unmetered: true });
  },
  prepareCommit() { return []; },
  prepareRelease() { return []; }
});

export function selectUsageGate({ configuredGate, appEnv, enforcement }) {
  if (enforcement !== "enforce" && enforcement !== "off") return denyAllGate;
  if (configuredGate && isUsageGate(configuredGate)) return configuredGate;
  if (enforcement === "off" && (appEnv === "development" || appEnv === "test")) return unmeteredGate;
  return denyAllGate;
}

export function assertRealAdapterAllowed({ enforcement }) {
  if (enforcement !== "enforce") throw new Error("Real interpreter adapter requires enforced commercial usage");
  return true;
}
