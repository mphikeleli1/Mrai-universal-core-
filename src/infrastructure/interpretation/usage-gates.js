import { isUsageGate } from "../../core/ports/interpretation.js";

export const denyAllGate = Object.freeze({
  async reserve() { return Object.freeze({ allowed: false, reason: "GATE_DENIED" }); },
  prepareCommit() { return []; },
  prepareRelease() { return []; },
  reservationGuard() { return Object.freeze({ sql: "1=1", params: [] }); }
});

export const unmeteredGate = Object.freeze({
  async reserve({ jobId, generation, appEnv, enforcement }) {
    if (enforcement !== "off" || (appEnv !== "development" && appEnv !== "test")) {
      return Object.freeze({ allowed: false, reason: "GATE_DENIED" });
    }
    return Object.freeze({ allowed: true, reservationId: "unmetered:" + jobId + ":" + generation, unmetered: true });
  },
  prepareCommit() { return []; },
  prepareRelease() { return []; },
  reservationGuard() { return Object.freeze({ sql: "1=1", params: [] }); }
});

export function selectUsageGate({ configuredGate, appEnv, enforcement }) {
  if (enforcement !== "enforce" && enforcement !== "off") return denyAllGate;
  if (enforcement === "off") {
    return (appEnv === "development" || appEnv === "test") ? unmeteredGate : denyAllGate;
  }
  return configuredGate && isUsageGate(configuredGate) ? configuredGate : denyAllGate;
}

export function assertRealAdapterAllowed({ enforcement }) {
  if (enforcement !== "enforce") throw new Error("Real interpreter adapter requires enforced commercial usage");
  return true;
}
