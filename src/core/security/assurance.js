import { assertUtcTimestamp } from "../contracts/index.js";
export function hasValidAssurance(grants, context) {
  const nowText = assertUtcTimestamp(context?.now, "assurance.now");
  const now = Date.parse(nowText);
  return grants.some(grant => {
    try {
      assertUtcTimestamp(grant.issuedAt, "grant.issuedAt");
      assertUtcTimestamp(grant.expiresAt, "grant.expiresAt");
      if (grant.revokedAt) assertUtcTimestamp(grant.revokedAt, "grant.revokedAt");
    } catch { return false; }
    return grant.ownerUserId === context.ownerUserId &&
      grant.purpose === context.purpose &&
      grant.assuranceLevel === (context.level ?? "vault_unlocked") &&
      !grant.revokedAt && Date.parse(grant.issuedAt) <= now && Date.parse(grant.expiresAt) > now;
  });
}
export function assertAssurance(grants, context) {
  if (!hasValidAssurance(grants, context)) {
    throw Object.assign(new Error("Current security check required"), { code: "ASSURANCE_REQUIRED" });
  }
}
