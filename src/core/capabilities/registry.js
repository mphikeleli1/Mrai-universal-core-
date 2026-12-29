import { validateCapabilityPack, validateCapabilityCatalogueEntry } from "./pack-contract.js";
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

export function createCapabilityCatalogue(entries = []) {
  if (!Array.isArray(entries)) throw new TypeError("Capability catalogue must be an array");
  const osIds = new Set(entries
    .filter(candidate => candidate && typeof candidate === "object" && candidate.kind === "os")
    .map(candidate => candidate.id));
  const byId = new Map();
  for (const candidate of entries) {
    const checked = validateCapabilityCatalogueEntry(candidate,{osIds});
    if (!checked.valid || byId.has(checked.value.id)) throw new TypeError("Invalid or duplicate capability catalogue entry");
    byId.set(checked.value.id, Object.freeze({...checked.value,capability_id:checked.value.id}));
  }
  return Object.freeze({
    list:() => Object.freeze([...byId.values()]),
    get:id => byId.get(id) ?? null
  });
}
