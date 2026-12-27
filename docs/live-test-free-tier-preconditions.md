# Live-test free-tier preconditions and usage limits

This is a layered control. **The SQL UsageGate ceilings are a graceful pause, not the no-charge guarantee.**

## Required account precondition — manual confirmation by B

Before enabling any model execution in the isolated live-test Worker, open Cloudflare **Billing** and confirm both:

1. Workers plan is **Free**.
2. **No payment method** is saved to the Cloudflare account.

The application cannot inspect or prove either billing fact. Do not enable model execution unless both are confirmed. On the Cloudflare Workers Free plan, requests beyond the daily Workers AI free allowance are refused/rate-limited (HTTP 429, error 3036), rather than billed as overage. This account-plan behavior is the hard no-charge stop; it is not supplied by the SQL rows.

## Application-side layers

- **UsageGate ceilings:** pause below the stated daily free allowance to reduce the chance of reaching provider exhaustion. They are not a billing safeguard.
- **Pinned model:** the live-test deployment must set both AI_PRIMARY_MODEL and AI_FALLBACK_MODEL to @cf/meta/llama-3.3-70b-instruct-fp8-fast. No paid provider, paid model, or alternate model is permitted. Verify the deployed configuration before enabling execution.
- **Fail closed:** absent or invalid usage configuration denies the reservation. Missing any required model-role bound or either platform limit prevents a reservation.
- **Provider exhaustion:** Cloudflare error 3036 / HTTP 429 follows the existing retryable-then-safe-failure path. There is no paid fallback.

## Temporary engineering peg and ceilings

The reviewed SQL uses a deliberately conservative **engineering peg**, not a market price:

- 1 Neuron = 200 micro-ZAR.
- Input: 26,668 × 200 = 5,333,600 micro-ZAR per million tokens.
- Output: 204,805 × 200 = 40,961,000 micro-ZAR per million tokens.
- Each role is bounded at 21,008 input / 400 output tokens, with a worst-case row value of 128,433 micro-ZAR.
- The gate reserves all three roles together: 385,299 micro-ZAR per message.
- Daily pause ceiling: 9,000 Neurons = 1,800,000 micro-ZAR, leaving 1,000 Neurons below the stated 10,000/day Free allowance.
- Monthly pause ceiling: 31 × daily = 55,800,000 micro-ZAR. The daily ceiling binds first.

At the configured token bound, a completed primary-only message is approximately 642 Neurons, so the daily ceiling is roughly 11 completed primary-only messages. Retries and fallback attempts consume more.

At commercial launch, replace this temporary peg with new append-only effective_from rows using the then-current real model price and documented exchange rate. Do not reuse this engineering peg as a market rate.

## Scope and status

The reviewed SQL inserts UsageGate cost bounds, platform limits, and audit hashes only. It does not deploy the Worker, change execution flags, provision routes, configure webhooks, or send/receive WhatsApp messages. It remains unapplied until Claude reviews and explicitly approves it.