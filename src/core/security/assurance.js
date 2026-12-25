export function hasValidAssurance(grants,c){
 const now=Date.parse(c.now);if(!Number.isFinite(now))throw new TypeError("Invalid time");
 return grants.some(g=>g.ownerUserId===c.ownerUserId&&g.purpose===c.purpose&&g.assuranceLevel===(c.level??"vault_unlocked")&&!g.revokedAt&&Date.parse(g.issuedAt)<=now&&Date.parse(g.expiresAt)>now);
}
export function assertAssurance(grants,c){if(!hasValidAssurance(grants,c))throw Object.assign(new Error("Current security check required"),{code:"ASSURANCE_REQUIRED"});}