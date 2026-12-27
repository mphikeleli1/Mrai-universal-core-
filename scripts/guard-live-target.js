export const LIVE_DATABASE_NAME = "mrai-live-test-db";
export const LIVE_WORKER_NAME = "mrai-live-test";

export function assertLiveDatabaseName(value) {
  if (value !== LIVE_DATABASE_NAME || /^(myai_v25_db|mrai-preview-db)$/i.test(String(value))) {
    throw new TypeError("Live database target is not the approved new database");
  }
  return value;
}

export function assertLiveWorkerName(value) {
  if (value !== LIVE_WORKER_NAME) throw new TypeError("Live Worker target is not the approved new Worker");
  return value;
}
