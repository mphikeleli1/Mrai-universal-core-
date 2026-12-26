// Batch C intentionally has no enabled capabilities.
export const CAPABILITY_REGISTRY = Object.freeze([]);
export function hasCapability(capabilityId) {
  return CAPABILITY_REGISTRY.some(item => item.id === capabilityId);
}
