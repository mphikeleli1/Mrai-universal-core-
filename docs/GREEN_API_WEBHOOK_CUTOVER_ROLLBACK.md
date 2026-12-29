# Green API cutover and emergency stop

## Scope

This runbook covers a separately approved cutover to the isolated `mrai-live-test` Worker. It does not authorize or perform a cutover. The old-bot restoration path is not part of this plan.

The Green API instance may reboot for a few minutes after its settings are changed. Expect a brief interruption while it restarts. Do not print, log, or include the Green API instance ID in workflow output or reports.

## Before cutover: read-only snapshot

1. B must explicitly approve running **mrAI live - read-only Green API and Worker secret snapshot** against the exact `main` commit SHA. This approval is separate from approval to cut over.
2. Dispatch the snapshot workflow from `main` with that exact SHA.
3. The workflow makes only two GET requests: Green API `getSettings` and Cloudflare's Worker secret-name listing endpoint. It performs no `setSettings`, secret put/delete, deployment, or WhatsApp request.
4. Output is restricted to the webhook URL host/path/protocol, whether a webhook token is configured (yes/no), an allow-list of webhook flags, and Cloudflare Worker secret names. It never prints the raw Green API response or any secret value.
5. Review the snapshot and inspect the Worker logs around the previously observed 08:11 and 08:55 requests. `INGRESS_UNAUTHORISED` indicates the request failed authentication; `INGRESS_RECEIVED` indicates it passed authentication and reached Core ingress. Do not treat the requests as proof until those log entries are checked.

**Stop if the snapshot shows any webhook URL already configured.** The cutover runner deliberately refuses to rotate a token while an existing webhook target is configured. B must review that state and decide the next step separately; do not try to force the cutover.

## Before cutover

- Claude must approve the exact main commit SHA, target Worker, authorised test routes, and test window.
- Confirm the `mrai-live` GitHub environment secrets are present.
- Confirm the isolated Worker is deployed and its health endpoint is reachable.
- Keep all execution flags off unless separately approved. A webhook cutover does not authorize interpretation, replies, acknowledgements, or outbound delivery.
- The route allowlist remains limited to explicitly authorised test numbers (maximum three).

## Cutover

1. Run the manual **mrAI live - Green API webhook cutover** workflow from `main`, using the exact approved main commit SHA.
2. The workflow checks required secrets first, resolves the account's workers.dev subdomain through Cloudflare's API, and stops if it cannot obtain it. It does not guess a URL.
3. The workflow checks the new Worker's `/health` endpoint before making changes.
4. Before changing anything, the runner reads the current Green API settings into memory. It stops before mutation if the previous settings are incomplete, the prior token is masked/unreadable, or any webhook URL is already configured.
5. It generates a fresh 48-character webhook token, masks it, and installs it into the Worker through Wrangler stdin.
6. It calls Green API `setSettings` with the new webhook URL/token, `incomingWebhook: yes`, and `outgoingWebhook: no`.
7. It requires `setSettings` to return `saveSettings: true`, then polls `getSettings` for up to 5 minutes 30 seconds. It passes only when the exact HTTPS URL, `incomingWebhook: yes`, and `outgoingWebhook: no` are confirmed. Transient read failures are retried; a mismatch after the bounded window fails closed.
8. After settings are confirmed, the runner sends three harmless POSTs containing only the unhandled event type `mraiCutoverProbe`: no token (expected 401), wrong token (expected 401), and the new token (expected 200). The accepted probe should be logged as `INGRESS_IGNORED`; rejected probes should be logged as `INGRESS_UNAUTHORISED`. None should produce `INGRESS_RECEIVED` or invoke Core. Review these logs before any WhatsApp message is sent.
9. If any step after the settings mutation fails, the runner attempts to restore the preflight webhook URL/token and incoming/outgoing flags from its in-memory snapshot, then verifies restoration. Because preflight requires the old webhook URL to be empty, this rollback restores the provider to a detached state. If restoration fails, the workflow reports `rollback_failed`; use the emergency stop below.
10. Only after the workflow reports PASS and the probe logs have been reviewed may a separately approved WhatsApp test be considered.

The cutover does not enable interpretation, replies, acknowledgements, outbound delivery, or any other execution flag. It does not change other Green API webhook flags; the read-only snapshot reports those separately.

## Emergency stop

If anything is wrong, stop immediately:

1. Run the manual **mrAI emergency stop - disable execution and public endpoint** workflow from `main`, using the exact approved main commit SHA. It deploys the complete fail-closed configuration with all execution flags and the public endpoint off.
2. As a manual backstop, open the Green API console, clear the configured **Webhook URL**, and save the settings. Do not delete the Green API instance.
3. Keep the system stopped. Do not re-enable the endpoint or any execution flag until Claude has reviewed the incident and explicitly approved the next action.

There is no old-bot restoration procedure in this plan.
