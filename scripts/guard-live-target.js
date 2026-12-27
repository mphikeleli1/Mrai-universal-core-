export const LIVE_DATABASE_NAME = "mrai-live-test-db";
export const LIVE_WORKER_NAME = "mrai-live-test";

const LEGACY_DATABASE_NAMES = Object.freeze([
  ["myai", "v25", "db"].join("_"),
  ["mrai", "preview", "db"].join("-")
]);

export function assertLiveDatabaseName(value) {
  if (value !== LIVE_DATABASE_NAME || LEGACY_DATABASE_NAMES.includes(String(value).toLowerCase())) {
    throw new TypeError("Live database target is not the approved new database");
  }
  return value;
}

export function assertLiveWorkerName(value) {
  if (value !== LIVE_WORKER_NAME) throw new TypeError("Live Worker target is not the approved new Worker");
  return value;
}
