const WORKER_NAME = "mrai-live-test";

if (process.env.MRAI_LIVE_WORKER_NAME !== WORKER_NAME) {
  throw new TypeError("Live Worker target is not the approved existing Worker");
}
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!accountId || !token) throw new TypeError("Cloudflare Worker verification credentials are missing");
const response = await fetch(
  "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/workers/scripts/" + encodeURIComponent(WORKER_NAME),
  { headers: { Authorization: "Bearer " + token } }
);
if (response.status !== 200 && response.status !== 204) {
  throw new Error("The approved Worker must be created manually before GitHub deployment; refusing to create or target another Worker");
}
process.stdout.write("Existing approved Worker verified: " + WORKER_NAME + ".\n");
