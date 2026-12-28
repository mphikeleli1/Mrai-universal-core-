# Live-test Cloudflare Free preconditions

Cloudflare Free is the only enforced capacity limit during the testing period. The live-test Cloudflare account must remain on the Free plan with no payment method attached. This account-level condition is the spending control; the application cannot inspect or prove the account's billing configuration.

## Cloudflare hard limits

Cloudflare may refuse Workers AI requests when the Free allowance or capacity is exhausted. HTTP 429 and error 3036 must result in a safe pause/failure. The current adapter uses its bounded retry handling before safe failure; it must never retry indefinitely or fall back to a paid provider.

## Application-side accounting

- The daily and monthly `platform_limits` values are bookkeeping ceilings set out of reach for testing. They are not intended to cap use below Cloudflare's own Free limits.
- `operation_cost_bounds` remain in place for reservation accounting and diagnostics. This PR does not change them.
- Usage records remain available for diagnostics. They must not be confused with Cloudflare invoices or billable usage.
- Identity, sender authorisation, consent, execution validation, idempotency and safe failure controls remain enforced.

## Reviewed SQL

`sql/live-reviewed/20261228-testing-limits.sql` appends daily and monthly platform limit rows effective 2026-12-28T00:00:00.000Z, each set to 1,000,000,000,000 micro-ZAR. Matching `config_audit` rows use the repository's canonical SHA-256 hash convention.

The SQL changes configuration only. It does not apply itself, deploy a Worker, change execution flags, provision routes, change secrets, or send/receive WhatsApp messages. It must remain unapplied until Claude reviews and explicitly approves it.
