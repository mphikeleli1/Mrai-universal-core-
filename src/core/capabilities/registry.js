import { validateCapabilityPack } from "./pack-contract.js";
export function createCapabilityRegistry(packs = []) {
  if (!Array.isArray(packs)) throw new TypeError("Capability packs must be an array");
  const byId = new Map();
  for (const candidate of packs) {
    const checked = validateCapabilityPack(candidate);
    if (!checked.valid || byId.has(checked.value.capability_id)) throw new TypeError("Invalid or duplicate capability pack");
    byId.set(checked.value.capability_id, checked.value);
  }
  return Object.freeze({
    list:() => Object.freeze([...byId.values()]),
    get:id => byId.get(id) ?? null
  });
}
export const CAPABILITY_REGISTRY = createCapabilityRegistry([]);
