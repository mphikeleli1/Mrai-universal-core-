import { readEnvironment } from "./environment.js";
import { runtimePolicy } from "./runtime-policy.js";

export function readConfig(source = process.env) {
  const environment = readEnvironment(source);
  return Object.freeze({
    ...environment,
    ...runtimePolicy(environment.appEnv)
  });
}
