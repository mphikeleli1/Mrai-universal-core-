const POLICIES = Object.freeze({
  development: Object.freeze({ exposeDetailedErrors: true, allowDebugLogs: true }),
  test: Object.freeze({ exposeDetailedErrors: true, allowDebugLogs: true }),
  preview: Object.freeze({ exposeDetailedErrors: false, allowDebugLogs: false }),
  production: Object.freeze({ exposeDetailedErrors: false, allowDebugLogs: false })
});

export function runtimePolicy(appEnv) {
  const policy = POLICIES[appEnv];
  if (!policy) throw new Error("A valid application environment is required");
  return policy;
}
