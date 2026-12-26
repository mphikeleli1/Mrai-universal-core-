export function createFakeInterpreter({ responses = [], modelId = "fake-v1" } = {}) {
  const queue = [...responses];
  let calls = 0;
  return Object.freeze({
    modelId,
    get calls() { return calls; },
    async interpret(input) {
      calls += 1;
      const next = queue.length ? queue.shift() : { outcome: "ok", raw: JSON.stringify({
        v:1,kind:"informational",language:"und",summary:"Request received for interpretation",
        capability_id:null,clarification:null,confidence:"low",flags:[]
      }) };
      return next;
    }
  });
}
