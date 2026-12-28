# Green API cutover and emergency stop

## Scope

This runbook covers a separately approved cutover to the isolated `mrai-live-test` Worker. It does not authorize or perform a cutover. The old-bot restoration path is not part of this plan.

The Green API instance may reboot for a few minutes after its settings are changed. Expect a brief interruption while it restarts. Do not print, log, or include the Green API instance ID in workflow output or reports.

## Before cutover

- The repository owner must approve the exact main commit SHA, target Worker, authorised test routes, and test window.
- Confirm the `mrai-live` GitHub environment secrets are present.
- Confirm the isolated Worker is deployed and its health endpoint is reachable.
- Keep all execution flags off unless separately approved. A webhook cutover does not authorize interpretation, replies, acknowledgements, or outbound delivery.
- The route allowlist remains limited to explicitly authorised test numbers (maximum three).

## Cutover

1. Run the manual **mrAI live - Green API webhook cutover** workflow from `main`, using the exact approved main commit SHA.
2. The workflow checks required secrets first, resolves the account's workers.dev subdomain through Cloudflare's API, and stops if it cannot obtain it. It does not guess a URL.
3. The workflow checks the new Worker's `/health` endpoint before making changes.
4. It generates a fresh 48-character webhook token, masks it, and installs it into the Worker through Wrangler stdin.
5. It calls Green API `setSettings` with only `webhookUrl`, `webhookUrlToken`, `incomingWebhook: yes`, and `outgoingWebhook: yes`.
6. It requires `setSettings` to return `saveSettings: true`, then polls `getSettings` for up to 5 minutes 30 seconds because Green API documents that settings can take up to 5 minutes to apply. It passes only when the exact HTTPS webhook origin and path plus `incomingWebhook: yes` and `outgoingWebhook: yes` are confirmed. The provider's settings response may not reliably reveal the configured webhook token, so token readback is deliberately not used as a pass/fail condition. Transient read failures are retried; a mismatch after the bounded window fails closed. Workflow output is limited to safe PASS or stage-labelled FAIL; it must not print the instance ID, token, or provider response body.
7. Only after the workflow reports PASS should the separately approved test be performed.

The Worker acknowledges unhandled webhook event types with HTTP 200 and takes no action for them. A webhook cutover alone does not enable any execution flag.

## Emergency stop

If anything is wrong, stop immediately:

1. Run the manual **mrAI emergency stop - disable execution and public endpoint** workflow from `main`, using the exact approved main commit SHA. It deploys the complete fail-closed configuration with all execution flags and the public endpoint off.
2. As a manual backstop, open the Green API console, clear the configured **Webhook URL**, and save the settings. Do not delete the Green API instance.
3. Keep the system stopped. Do not re-enable the endpoint or any execution flag until the repository owner has reviewed the incident and explicitly approved the next action.

There is no old-bot restoration procedure in this plan.
