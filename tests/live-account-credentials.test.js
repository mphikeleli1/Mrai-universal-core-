import test from "node:test";
import assert from "node:assert/strict";
import { validateCloudflareCredentials } from "../scripts/guard-live-account.js";

const validAccountId = "0123456789abcdef0123456789abcdef";
const validToken = "a-valid-cloudflare-token-value";

test("Cloudflare credential validation accepts valid credentials", () => {
  assert.equal(
    validateCloudflareCredentials({ accountId: validAccountId, token: validToken }),
    true
  );
});

test("Cloudflare credential validation reports missing credentials by name", () => {
  assert.throws(
    () => validateCloudflareCredentials({ accountId: "", token: undefined }),
    error => {
      assert.match(error.message, /missing: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN/);
      assert.doesNotMatch(error.message, /undefined|null/);
      return true;
    }
  );
});

test("Cloudflare credential validation reports malformed credentials separately", () => {
  assert.throws(
    () => validateCloudflareCredentials({ accountId: "bad-account-id", token: "short" }),
    error => {
      assert.match(error.message, /malformed: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN/);
      assert.doesNotMatch(error.message, /bad-account-id|short/);
      return true;
    }
  );
});
