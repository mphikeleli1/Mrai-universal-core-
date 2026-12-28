# Green API webhook cutover and rollback runbook

## Status and safety boundary

This document describes a future, separately approved webhook cutover. It does not authorize or perform one.

- The existing/old mrAI bot remains the active receiver until the Green API instance's webhook destination is changed.
- A Green API instance has one configured webhook destination. Pointing it at the new Worker diverts webhook events away from the old bot; the old bot will stop receiving new events from that instance while the new destination is configured.
- Restoring the old webhook destination returns event delivery to the old bot, subject to the old Worker and its credentials still being healthy.
- Do not change the Green API webhook, old Worker, old secrets, or old Cloudflare resources as part of deployment or documentation work.
- Do not perform a cutover until Claude has reviewed and explicitly approved the exact target URL, authentication-header configuration, allowlist, test window, and rollback owner.

## What the isolated Worker deployment does (and does not do)

The isolated Worker deployment workflow prepares its config with every execution flag defaulting to `off`. It also sets `workers_dev = false` and `preview_urls = false`. Therefore, that deployment does not create an enabled public Workers.dev endpoint and does not make the new Worker an available webhook destination by itself.

The Worker code accepts:
- `POST /webhook/whatsapp` for Green API webhook events.
- `GET /health` for a basic health response.

The deployment workflow installs the three Green API connection credentials from the protected `mrai-live` environment. It generates a fresh 48-character cryptographically random `GREEN_API_WEBHOOK_TOKEN` inside the runner, registers it with GitHub Actions masking, and pipes it directly to Wrangler over stdin. The token is not a GitHub environment secret, workflow output, artifact, or log value. No person needs to create, copy, or receive it. The separate flag-change workflow deliberately does not overwrite or require this Worker secret; it remains installed across ordinary flag-only deployments.

Until a separately approved cutover, the generated token is unknown outside the Worker secret store and the Green API instance remains configured to send webhooks to its existing destination. The new webhook endpoint therefore remains closed to unauthenticated requests and receives no events from the existing instance.

A later, separately reviewed infrastructure step must intentionally enable a public `workers.dev` endpoint or another controlled route before any webhook cutover can be considered. The existing live-config workflow input `public_endpoint` defaults to `off`; switching it `on` exposes the Worker at a public `workers.dev` URL. Do not enable it as part of deployment or credential validation. Do not guess or construct a destination URL from the Worker name.

## Green API credential verification

The separate protected workflow `mrAI live - read-only Green API credential check` calls the documented `GET /waInstance{idInstance}/getSettings/{apiTokenInstance}` method. It validates the returned settings shape and reports only PASS/FAIL plus the API hostname. It does not call `SetSettings`, change the instance, alter the webhook destination, or print the response body or credential-bearing request URL.

Green API documents these exact settings calls:

- **Read:** `GET {{apiUrl}}/waInstance{{idInstance}}/getSettings/{{apiTokenInstance}}` with no request body. The documented response includes fields such as `wid`, `webhookUrl`, and `webhookUrlToken`. See [GetSettings](https://green-api.com/en/docs/api/account/GetSettings/).
- **Write:** `POST {{apiUrl}}/waInstance{{idInstance}}/setSettings/{{apiTokenInstance}}` with a JSON body. The relevant documented fields are `webhookUrl`, `webhookUrlToken`, and `incomingWebhook` (set to `yes` to receive incoming-message notifications). See [SetSettings](https://green-api.com/en/docs/api/account/SetSettings/).

Green API documents `webhookUrlToken` as the webhook authorization value. Its webhook documentation says the server sends an `Authorization` header; for Bearer authorization, the configured value is `Bearer <token>` and the resulting header is `Authorization: Bearer <token>`. The current Worker checks for that exact header. This is documentation-verified; the actual instance configuration must still be checked during the separately approved cutover. See [Webhook Endpoint technology](https://green-api.com/en/docs/api/receiving/technology-webhook-endpoint/).

Green API's `GetSettings` response documentation lists a `webhookUrlToken` field, but does not establish whether the API returns the original usable token or a masked/empty value in every account. Whether the old token can be recovered through this API is therefore **unverified**. Until tested safely, retain the old webhook authentication configuration privately for rollback.


## Single-webhook impact

Changing the webhook destination on the existing Green API instance is a receiver cutover, not a parallel/broadcast arrangement:

1. Before the change, the old bot receives the instance's webhook events.
2. After the change, the new destination receives the instance's webhook events instead.
3. The old bot does not continue receiving those events in parallel.
4. During the interval in which the new destination is configured, senders not provisioned in the new system's authorised route allowlist receive no mrAI reply from the new system.

If uninterrupted service to existing users is required, do not cut over this shared instance until a separately provisioned second instance/number or another architect-approved migration arrangement exists. Availability, cost, and eligibility of a second Green API instance have not been established in this repository.

## New-system sender allowlist behaviour

The current inbound path accepts a WhatsApp sender only when its sender number resolves to an active `channel_routes` record.

- The live route-provisioning workflow is designed for one to three explicitly authorised test chat IDs and enforces a hard cap of three active routes.
- A valid incoming message from a sender without an active route is returned as `not_allowlisted`; the Worker acknowledges the webhook with HTTP 200 and does not enqueue an acknowledgement or user-facing reply for that sender.
- The allowlist is not a public sign-up mechanism. Do not add senders during cutover unless they are explicitly authorised and the route-provisioning step has separate approval.
- Provider status events are handled as status evidence; they do not create an authorised user route.
- An authorised test number is the number the operator sends a message **from** using their own phone. The bot's own WhatsApp number is the number linked to the Green API instance.
- Keep the authorised test list limited to the approved numbers. Do not assume that the old bot's user base is automatically imported.

## Pre-cutover checklist (must be completed and approved separately)

Do not proceed unless every item is confirmed:

- [ ] Claude has approved the exact cutover plan and a maintenance/test window.
- [ ] The old webhook destination has been recorded privately in the password manager, exactly as displayed/configured in Green API. Do not put it in GitHub, issues, logs, or chat.
- [ ] Before cutover, confirm you hold the old Worker's `SENTINEL_ADMIN_TOKEN` or can read the old webhook token in the Green API console. Do not put either credential in GitHub, issues, logs, or chat.
- [ ] The old Worker is still deployed and its existing credentials/configuration have not been changed.
- [ ] The new Worker has a separately approved, reachable HTTPS route. Confirm the exact URL from Cloudflare; do not infer it.
- [ ] The new endpoint's `Authorization: Bearer` requirement has been verified against the actual Green API webhook configuration.
- [ ] The new Worker has been separately configured with the approved test allowlist (maximum three routes); verify the authorised route count without exposing phone numbers.
- [ ] All execution flags remain off unless a separate approval explicitly authorises a particular test capability. A webhook cutover alone is not approval to enable interpretation, replies, acknowledgements, or outbound delivery.
- [ ] A person is assigned to monitor delivery and can immediately restore the old destination.
- [ ] The rollback details are available privately before the destination is changed.

## Cutover sequence (future approval required)

1. Confirm the pre-cutover checklist immediately before the change.
2. In the Green API console or a separately approved future cutover workflow, configure the exact new Worker HTTPS URL and the generated webhook token using Green API's documented Bearer format. Do not change the destination during deployment or credential validation.
3. Save the change only after Claude's explicit cutover approval.
4. Send a test message only from an explicitly authorised test number.
5. Verify the new endpoint receives the webhook, authenticates it, and persists the inbound event. Verify that an unlisted sender receives no reply and causes no user route or side effect.
6. Do not enable any execution or outbound flags as part of this runbook. Any such change requires its own reviewed and approved operation.
7. If any check fails, stop testing and execute rollback immediately.

## Rollback sequence

1. Confirm you hold the old Worker's `SENTINEL_ADMIN_TOKEN` or can read the old webhook token in the Green API console.
2. Re-run the old Worker's own setup endpoint: `POST /api/v25/webhook/greenapi/setup`. The endpoint is protected by `SENTINEL_ADMIN_TOKEN`; send the admin credential only through the protected request header required by that endpoint. Never place it in a URL, issue, log, or chat.
3. The old Worker's setup endpoint registers its own old callback URL and webhook authentication configuration with Green API. Do not substitute the new Worker's URL or new webhook token.
4. Verify the old bot receives a test message and responds as expected.
5. Confirm that the old bot is again the active receiver before ending the incident.
6. Preserve diagnostic evidence without copying secrets, phone numbers, message bodies, or authentication headers into logs or chat.
7. Notify Claude of the outcome. Do not delete the new Worker, alter secrets, change routes, or modify either database during rollback unless separately instructed and approved.

## Stop conditions

Stop without making further changes if:
- The old webhook destination or its restoration details are unavailable.
- The exact new public HTTPS route has not been explicitly provisioned and verified.
- Green API cannot be configured to send the required Bearer authorization header.
- The new endpoint fails authentication, validation, persistence, or the authorised-sender test.
- Any unapproved sender receives a reply.
- The old bot cannot be promptly restored.
- The observed configuration differs from this runbook or Claude's approved cutover plan.

A failed or uncertain cutover is not a reason to relax authentication, expand the allowlist, enable flags, or continue sending messages. Restore the old destination and stop.
