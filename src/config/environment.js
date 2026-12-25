const ALLOWED_ENVIRONMENTS = new Set(["development", "test", "preview", "production"]);

export function readEnvironment(source = process.env) {
  const appEnv = source.APP_ENV ?? "development";
  if (!ALLOWED_ENVIRONMENTS.has(appEnv)) {
    throw new Error("APP_ENV must be development, test, preview, or production");
  }

  const logLevel = source.LOG_LEVEL ?? "info";
  if (!["debug", "info", "warn", "error"].includes(logLevel)) {
    throw new Error("LOG_LEVEL is invalid");
  }

  return Object.freeze({ appEnv, logLevel });
}
