// Observation-only telemetry for the scheduled sweep.
//
// What is counted (these are application-side call counts, NOT Cloudflare's billed subrequest total):
//   d1_statement_calls  - each .run(), .all(), .first() or .raw() on a statement created through the wrapped env.DB
//                         (including statements returned by .bind()).
//   d1_batch_calls      - each env.DB.batch([...]) call; counted once however many statements it contains.
//   d1_batch_members    - total statements passed to those batch calls (they are not also counted as statement calls).
//   fetch_calls         - calls made through the fetchImpl handed to createChannelRuntime (Green API sends).
//   ai_run_calls        - each env.AI.run(...) call made through the wrapped env.AI.
// What is NOT counted:
//   env.DB.exec(), env.DB.dump(), env.DB.withSession() and anything created from them; any D1 or AI call made
//   outside the wrapped environment (the webhook path, code that captured env before wrapping); other AI binding
//   methods; other bindings (KV, R2, queues); direct global fetch() calls that bypass fetchImpl; and Cloudflare's own
//   platform accounting, which may count batches or bindings differently.
// Telemetry never changes arguments, results or errors, and never throws into the sweep.

export const SWEEP_PHASE_NAMES = Object.freeze([
  "outbox_expiry", "status_reconcile", "acknowledgements",
  "interpretation", "intake", "usage", "drain"
]);

const PHASES = new Set(SWEEP_PHASE_NAMES);
const COUNTED_STATEMENT_METHODS = new Set(["run", "all", "first", "raw"]);
const MAX_REPORTED = 1_000_000_000;

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_REPORTED ? String(value) : "unknown";
}

function safeNow(nowMs) {
  try {
    const value = nowMs();
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function isoOrUnknown(ms) {
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : "unknown";
}

function countingD1(db, counts) {
  const originals = new WeakMap();
  const wrapStatement = statement => {
    const wrapper = new Proxy(statement, {
      get(target, property) {
        if (property === "bind") return (...args) => wrapStatement(target.bind(...args));
        const value = target[property];
        if (typeof value !== "function") return value;
        if (COUNTED_STATEMENT_METHODS.has(property)) {
          return (...args) => { counts.d1StatementCalls += 1; return value.apply(target, args); };
        }
        return value.bind(target);
      }
    });
    originals.set(wrapper, statement);
    return wrapper;
  };
  return new Proxy(db, {
    get(target, property) {
      if (property === "prepare") return (...args) => wrapStatement(target.prepare(...args));
      if (property === "batch") {
        return statements => {
          counts.d1BatchCalls += 1;
          if (Array.isArray(statements)) counts.d1BatchMembers += statements.length;
          return target.batch(Array.isArray(statements)
            ? statements.map(statement => originals.get(statement) ?? statement)
            : statements);
        };
      }
      const value = target[property];
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function countingAi(ai, counts) {
  return new Proxy(ai, {
    get(target, property) {
      const value = target[property];
      if (typeof value !== "function") return value;
      if (property === "run") return (...args) => { counts.aiRunCalls += 1; return value.apply(target, args); };
      return value.bind(target);
    }
  });
}

// A read-through view of env: DB and AI come from `overrides`, everything else is read from the real env with the
// real env as `this` (so getters and inherited accessors behave exactly as they do without the wrapper). The proxy
// target is an empty object, so a frozen env cannot trigger Proxy invariant errors. Assignments stay local to the view
// and never modify the real env.
function overlayEnv(env, overrides) {
  const local = Object.create(null);
  Object.assign(local, overrides);
  const isLocal = property => Object.prototype.hasOwnProperty.call(local, property);
  return new Proxy({}, {
    get(_target, property) {
      return isLocal(property) ? local[property] : Reflect.get(env, property, env);
    },
    has(_target, property) {
      return isLocal(property) || Reflect.has(env, property);
    },
    ownKeys() {
      return [...new Set([...Reflect.ownKeys(env), ...Reflect.ownKeys(local)])];
    },
    getOwnPropertyDescriptor(_target, property) {
      if (isLocal(property)) return { value: local[property], enumerable: true, writable: true, configurable: true };
      const descriptor = Reflect.getOwnPropertyDescriptor(env, property);
      if (!descriptor) return undefined;
      return { value: Reflect.get(env, property, env), enumerable: descriptor.enumerable, writable: true, configurable: true };
    },
    set(_target, property, value) {
      local[property] = value;
      return true;
    },
    defineProperty(_target, property, descriptor) {
      if ("value" in descriptor) local[property] = descriptor.value;
      else if (typeof descriptor.get === "function") local[property] = descriptor.get.call(env);
      return true;
    },
    deleteProperty(_target, property) {
      delete local[property];
      return true;
    }
  });
}

export function createSweepTelemetry({ nowMs = () => Date.now() } = {}) {
  const counts = { d1StatementCalls: 0, d1BatchCalls: 0, d1BatchMembers: 0, fetchCalls: 0, aiRunCalls: 0 };
  const phaseMs = new Map();
  const startedAtMs = nowMs();
  return Object.freeze({
    counts,
    startedAtMs,
    nowMs,
    wrapEnv(env) {
      if (!env || typeof env !== "object" || !env.DB || typeof env.DB.prepare !== "function") return env;
      const overrides = { DB: countingD1(env.DB, counts) };
      if (env.AI && typeof env.AI.run === "function") overrides.AI = countingAi(env.AI, counts);
      return overlayEnv(env, overrides);
    },
    countingFetch(fetchImpl = fetch) {
      return (...args) => { counts.fetchCalls += 1; return fetchImpl(...args); };
    },
    async phase(name, work) {
      if (!PHASES.has(name)) return await work();
      const started = safeNow(nowMs);
      try {
        return await work();
      } finally {
        try {
          const ended = safeNow(nowMs);
          if (started !== null && ended !== null) phaseMs.set(name, (phaseMs.get(name) || 0) + Math.max(0, ended - started));
        } catch {
          // A timing failure must never replace the phase's own result or error.
        }
      }
    },
    phaseMs() {
      return new Map(phaseMs);
    }
  });
}

export function formatSweepTelemetry(telemetry, { status, scheduledTimeMs = null, result = null, endedAtMs = telemetry.nowMs() } = {}) {
  const safeStatus = status === "ok" ? "ok" : "error";
  const started = telemetry.startedAtMs;
  const delay = Number.isFinite(scheduledTimeMs) ? Math.max(0, Math.round(started - scheduledTimeMs)) : null;
  const phases = [...telemetry.phaseMs().entries()]
    .filter(([name]) => PHASES.has(name))
    .map(([name, ms]) => name + ":" + count(Math.round(ms)))
    .join(",") || "none";
  const interpretations = result?.interpretations && typeof result.interpretations === "object" ? result.interpretations : {};
  const intake = result?.intake && typeof result.intake === "object" ? result.intake : {};
  return [
    "SWEEP_TELEMETRY",
    "status=" + safeStatus,
    "scheduled_at=" + isoOrUnknown(scheduledTimeMs),
    "start_delay_ms=" + (delay === null ? "unknown" : count(delay)),
    "started_at=" + isoOrUnknown(started),
    "ended_at=" + isoOrUnknown(endedAtMs),
    "duration_ms=" + count(Math.max(0, Math.round(endedAtMs - started))),
    "d1_statement_calls=" + count(telemetry.counts.d1StatementCalls),
    "d1_batch_calls=" + count(telemetry.counts.d1BatchCalls),
    "d1_batch_members=" + count(telemetry.counts.d1BatchMembers),
    "fetch_calls=" + count(telemetry.counts.fetchCalls),
    "ai_run_calls=" + count(telemetry.counts.aiRunCalls),
    "phases_ms=" + phases,
    "jobs_created=" + count(interpretations.created),
    "jobs_recovered=" + count(interpretations.recovered),
    "jobs_expired=" + count(interpretations.expired),
    "jobs_processed=" + count(interpretations.processed),
    "intake_handled=" + count(intake.handled),
    "intake_expired=" + count(intake.expired),
    "acknowledgements=" + count(result?.acknowledgements),
    "drained=" + count(result?.drained)
  ].join(" ");
}

export function emitSweepTelemetry(telemetry, options, log = line => console.info(line)) {
  try {
    if (!telemetry) return;
    log(formatSweepTelemetry(telemetry, options));
  } catch {
    // Diagnostics must never affect the sweep outcome.
  }
}

export function observeSweep(sweepPromise, { telemetry, scheduledTimeMs = null, onFailure, log } = {}) {
  return Promise.resolve(sweepPromise).then(
    result => {
      emitSweepTelemetry(telemetry, { status: "ok", scheduledTimeMs, result }, log);
      return result;
    },
    () => {
      // Same behaviour as the original `.catch(() => console.error("CHANNEL_SWEEPER_FAILED"))`: the failure is
      // reported once and the promise handed to waitUntil resolves. Diagnostics may not throw either way.
      emitSweepTelemetry(telemetry, { status: "error", scheduledTimeMs }, log);
      try {
        if (typeof onFailure === "function") onFailure();
      } catch {
        // A failing reporter must not turn a handled sweep failure into an unhandled rejection.
      }
    }
  );
}
