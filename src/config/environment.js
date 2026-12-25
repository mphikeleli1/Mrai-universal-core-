const ALLOWED_ENVIRONMENTS = new Set(["development", "test", "preview", "production"]);
const ALLOWED_LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);

export function readEnvironment(source = process.env) {
  const inferredProduction = source.NODE_ENV === "production";
  if (inferredProduction && source.APP_ENV === undefined) {
    throw new Error("APP_ENV must be explicitly set in production");
  }

  const appEnv = source.APP_ENV ?? "development";
  if (!ALLOWED_ENVIRONMENTS.has(appEnv)) {
    throw new Error("APP_ENV must be development, test, preview, or production");
  }
  if (inferredProduction && appEnv !== "production") {
    throw new Error("APP_ENV must be production when NODE_ENV is production");
  }

  const logLevel = source.LOG_LEVEL ?? "info";
  if (!ALLOWED_LOG_LEVELS.has(logLevel)) {
    throw new Error("LOG_LEVEL is invalid");
  }

  return Object.freeze({ appEnv, logLevel });
}
