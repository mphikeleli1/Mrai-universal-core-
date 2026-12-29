// Conservative token bounds for interpretation provider reservations.
// One token per UTF-8 byte is assumed for the prompt and maximum user input.
export const MIN_INTERPRETATION_OUTPUT_TOKENS = 2000;
export const MIN_INTERPRETATION_INPUT_TOKENS = 21008;
export const INTERPRETATION_MODEL_ROLES = Object.freeze([
  "primary",
  "primary_retry",
  "fallback"
]);
export const MICRO_ZAR_PER_ZAR = 1_000_000;
export const MILLI_UNITS_PER_INTERPRETATION = 1_000;
export const UNCERTAIN_COST_SETTLEMENT_MS = 24 * 60 * 60 * 1000;
export const STALE_RESERVATION_AGE_MS = 60 * 1000;
export const USAGE_LEDGER_RETENTION_MONTHS = 13;
