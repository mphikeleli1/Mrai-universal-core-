# Controlled mrAI live-test preparation

This document describes setup only. Creating resources, applying migrations, deploying, provisioning routes, changing flags, or sending WhatsApp messages requires a separate explicit approval and a separate manual workflow run.

## Public-repository safety

This repository is public. Workflow inputs and Actions logs are public. Therefore:
- Never put a phone number, WhatsApp chat ID, API token, master secret, key, ciphertext, or personal data in a workflow input, commit, issue, or log.
- Test chat IDs are read only from GitHub environment secrets: `MRAI_TEST_CHAT_ID_1`, then optionally `_2` and `_3`. The SQL inserts enforce a hard maximum of three active routes, including routes already present.
- Every live workflow is `workflow_dispatch` only, has `contents: read`, checks out `main`, verifies the exact expected commit SHA, uses a shared concurrency lock, and references the protected `mrai-live` environment.
- No live workflow is triggered by push, pull request, or `pull_request_target`. Each workflow has a defense-in-depth main-ref check. The protected environment's deployment-branch restriction to `main` is the hard boundary; a branch can change its own workflow guard.
- Actions are pinned to full commit SHAs. No workflow prints secret values or uploads generated SQL/key files as artifacts.
- Pull-request code receives no Cloudflare secrets. Live workflows can only run from `main` after merge and require the protected environment approval.

## GitHub environment setup (one-time)

The repository is public. GitHub's current documentation says required reviewers and environment secrets are available for public repositories on all current plans, including Free. Configure this before adding any environment secrets:

1. Repository Settings -> Environments -> New environment: `mrai-live`.
2. Add B's GitHub account as the only required reviewer.
3. Restrict deployment branches to `main`.
4. Do not enable self-review prevention if B is both the workflow initiator and required reviewer; B must be able to approve their own explicitly initiated run. Do not allow administrator bypass if the setting is available.
5. Only after protection is saved, add the environment secrets listed below.

GitHub does not let a workflow file create or enforce its own environment protection rules. A missing or incorrectly configured environment is a setup blocker; do not add secrets until the required reviewer and `main`-only deployment restriction are visibly configured. The branch restriction is essential because a workflow file on a feature branch could be modified to remove its own main-ref check.

## One unavoidable Cloudflare dashboard action

Cloudflare's current Workers authorization rules do not allow an API token to create a brand-new Worker. Creating one requires Workers Admin at product scope, and Cloudflare says API tokens do not support that platform-level Developer Platform role. Therefore GitHub cannot create the first Worker with the narrow token.

Before running the deploy workflow, B must create a dedicated Cloudflare account for the new mrAI core, then create an empty Worker named `mrai-live-test` in that account. Dashboard-created Workers may have `workers.dev` enabled by default: B must explicitly turn that URL off immediately after creating the placeholder and verify it is off. Do not add a route. The account must contain no legacy mrAI databases or production Workers. The workflow checks that this exact Worker already exists and fails closed if it does not. GitHub then handles deployments and secret installation. This extra account is the isolation boundary required by the documented token scopes.

## GitHub environment secrets

Add these only to the `mrai-live` environment, never repository-wide secrets:

- `CLOUDFLARE_API_TOKEN`: the new narrowly scoped token described below. Do not use the existing all-access token.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID.
- `MRAI_MASTER_SECRET_V1`: one high-entropy, random base64url-character secret of at least 43 characters. The implementation uses its ASCII/UTF-8 bytes directly as HKDF input; it does not base64-decode or require canonical base64 padding bits.
- `MRAI_TEST_CHAT_ID_1`: B's own authorised WhatsApp individual chat ID, entered only in GitHub Environment secrets. Add `_2` and `_3` only after separate approval.
- `GREEN_API_INSTANCE_ID`, `GREEN_API_API_TOKEN`, `GREEN_API_WEBHOOK_TOKEN`, and `GREEN_API_BASE_URL`: Green API instance settings, stored only as `mrai-live` environment secrets and installed on the Worker using Wrangler stdin. Do not add these until the Green API validation change is merged. Copy the base URL from the selected instance in the Green API console; validation accepts the documented HTTPS universal hosts `https://api.greenapi.com` and `https://api.green-api.com`, or an instance host under `*.api.green-api.com`, and rejects credentials, ports, paths, queries, fragments, and non-HTTPS URLs.
- Future rotation may add `MRAI_MASTER_SECRET_V2` and later versioned secrets. Keep older versions while data encrypted with them still exists.

Generate the master secret with the phone password manager's random password generator, using only base64url-safe characters. Reject repeated-character or patterned output. Never paste it into ChatGPT, Claude, GitHub files, workflow inputs, or logs. Keep a backup in the password manager. **If this master secret is lost, mrAI cannot decrypt data sealed with keys derived from it.** Losing it can make sealed user data permanently inaccessible.

## Master-key derivation

The workflow derives 32-byte AES/HMAC keys with HKDF-SHA256. The salt is fixed to the mrAI derivation domain, and the HKDF info strings are distinct: `seal:seal-v1` and `hmac:hmac-v1`. The derived maps are installed as Worker secrets using `wrangler secret put` with stdin only. The master secret and derived maps are never written to repository files, workflow inputs, artifacts, or command-line arguments. Derived values are masked before subsequent commands. Rotation adds a new master-secret version and new key IDs while retaining old derived keys in the maps so existing sealed data remains readable.

## Cloudflare API token: minimum permissions and limits

Do not use the existing all-access token.

The workflows need:
- **Account -> D1 -> Edit**: create the new D1 database, apply migrations/approved SQL, and run the small route/outbox safety queries. Cloudflare documents this as an account permission, not a per-database permission. It can write every D1 database in the selected account; the D1 API endpoints are account-scoped. No per-D1 API-token scope is documented.
- **Account -> Workers Scripts -> Edit**: deploy code and install Worker secrets on an existing Worker. Cloudflare documents this as the Editor role at the Workers product scope: it can update/deploy existing Workers but cannot create or delete Workers. This permission is also account-wide across existing Workers.

**Do not create this token in the existing Cloudflare account if that account contains legacy mrAI databases or production Workers.** The scripts' fixed-name guards prevent accidental targeting, but they cannot narrow the token's underlying authority. Use a dedicated Cloudflare account containing only this new mrAI test Worker and D1 database. In that isolated account, the two account-level permissions are confined to the new project's resources. The exact per-Worker API-token scope remains unverified and is not relied upon.

No Zone permissions, User permissions, KV, R2, Queues, Workers Routes, Workers AI, billing, or global account permissions are required by these workflows.

After a replacement token is safely stored and confirmed working, revoke the existing all-access token. Do not revoke it before then.

## Fixed targets and safeguards

- Worker: `mrai-live-test` (must be created manually once; GitHub only updates it).
- D1 database: `mrai-live-test-db`.
- Both targets are hard-coded and checked by scripts. Every remote workflow first lists all D1 databases and Workers in the selected Cloudflare account and refuses to continue if it sees any unexpected resource. The initial D1-creation workflow alone permits an empty D1 list (the expected database does not exist yet); after creation, every other remote workflow requires exactly the approved D1 database and exactly the approved Worker. This catches a wrong account ID or token before any remote change. The two legacy database targets are explicitly rejected.
- The live config is generated in runner temporary storage; the repository's local Wrangler config and migrations 0001-0005 remain unchanged.
- Initial deploy flags are all off: `INTERPRETER_ENABLED`, `CORE_REPLIES`, `CHANNEL_TEST_ACK`, `OUTBOUND_ENABLED`, `USAGE_WARNINGS`, and the public `workers.dev` endpoint. The flag workflow exposes a separate `public_endpoint` choice, default off; enable it only at the authenticated webhook setup step. `preview_urls` remain off.
- `OUTBOUND_ENABLED` is deny-by-default. When off, webhook ingress and scheduled sweeps do not enqueue acknowledgements, claim pending outbox rows, or send. Existing queued rows are preserved.
- The route provisioner derives keys in memory, reads chat IDs only from environment secrets, caps routes at three using conditional SQL, writes generated SQL only to runner temporary storage, applies it directly to D1, and deletes the temporary file. Dry-run output is limited to route counts and table names.
- D1 manages transactions itself; generated SQL contains no `BEGIN`, `COMMIT`, or other transaction-control statements. The multi-statement D1 request is submitted as a batch.
- The flag workflow defaults every execution flag and the public endpoint to off. It refuses unsafe combinations, and refuses to turn outbound on unless the pending outbox count is verified as zero. For first activation, enable outbound while the outbox is empty and keep replies/acknowledgements off; then use a separate approved run to enable the chosen reply path. If the system was paused with queued rows, do not simply re-enable outbound: first inspect and safely reconcile those rows through a separately reviewed procedure; never silently delete or force-send them. Green API settings are validated against the documented HTTPS host patterns and installed as Worker secrets via stdin in both deploy and flag workflows.
- The emergency hard-stop order is mandatory: first log out the Green API instance or clear its webhook in the Green API console; second, in the Cloudflare dashboard, turn `OUTBOUND_ENABLED` off and disable the `workers.dev` URL; third, run the `live-emergency-stop.yml` workflow. The first two actions are independent of D1 lookup and must not wait for the workflow.

## Emergency hard-stop order

Follow these three independent stops in this exact order:

1. **Green API console:** log out the instance or clear its webhook.
2. **Cloudflare dashboard:** turn `OUTBOUND_ENABLED` off and disable the `workers.dev` URL.
3. **Emergency workflow:** run `live-emergency-stop.yml` from `main` with the exact approved commit SHA and approve it through the protected `mrai-live` environment.

The first two stops do not depend on D1 lookup and must be done before starting the workflow. If the workflow's database lookup fails, it stops without preparing or deploying a partial configuration.

## Emergency stop workflow

The emergency workflow is manual-only, protected by the `mrai-live` environment, and requires the exact approved main commit SHA. It uses the Cloudflare API token and account ID, but does not require the master secret, derived keys, or Green API credentials.

It must resolve exactly one `mrai-live-test-db` database using `resolve-live-database.js` before preparing a deployment. If lookup fails, the workflow stops with a clear failure and changes nothing: no configuration is prepared and no deploy step runs. There is no partial-config or database-ID-free fallback. After successful resolution, it deploys a complete configuration with `INTERPRETER_ENABLED`, `CORE_REPLIES`, `CHANNEL_TEST_ACK`, `OUTBOUND_ENABLED`, and the public `workers.dev` endpoint all off. It does not delete resources or clear queued rows.

## Workflow inventory

- `live-create-database.yml`: dry-run defaults to true and performs local checks only. Remote creation/migrations require dry_run=false and the protected environment.
- `live-deploy-worker.yml`: deploys only the pre-created fixed Worker against the fixed new D1, with all execution flags off, then installs the derived key maps through stdin.
- `live-apply-reviewed-sql.yml`: accepts only a path under `sql/live-reviewed/` and applies the file from the exact checked-out main SHA.
- `live-provision-test-routes.yml`: dry-run defaults to true; remote route provisioning requires a separate manual run and protected environment approval.
- `live-set-flags.yml`: manual-only, protected, exact-SHA workflow; all flags default off and outbound activation is blocked while pending sends exist.
- `live-emergency-stop.yml`: manual-only, protected, exact-SHA emergency stop; resolves the exact D1 database before preparing or deploying a complete all-off configuration. Lookup failure stops before deployment.

No live Cloudflare workflow has been run as part of preparing this PR.
