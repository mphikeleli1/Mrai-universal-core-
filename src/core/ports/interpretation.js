export const InterpreterPort = Object.freeze({
  methods: Object.freeze(["interpret"]),
  name: "InterpreterPort"
});
export const UsageGate = Object.freeze({
  methods: Object.freeze(["reserve","prepareCommit","prepareRelease","reservationGuard"]),
  name: "UsageGate"
});
export function isInterpreterPort(port) {
  return Boolean(port && InterpreterPort.methods.every(method => typeof port[method] === "function"));
}
export function isUsageGate(gate) {
  return Boolean(gate && UsageGate.methods.every(method => typeof gate[method] === "function"));
}
