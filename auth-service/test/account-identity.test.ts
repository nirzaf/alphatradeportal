import assert from "node:assert/strict";
import test from "node:test";
import {
  CREDENTIAL_ACCOUNT_ISSUER,
  CREDENTIAL_PROVIDER_ID,
  credentialAccountIdentity,
} from "../src/account-identity.js";

test("credential accounts use Better Auth's stable local identity", () => {
  assert.deepEqual(credentialAccountIdentity("auth-user-42"), {
    accountId: "auth-user-42",
    issuer: "local:credential",
    providerId: "credential",
  });
  assert.equal(CREDENTIAL_ACCOUNT_ISSUER, "local:credential");
  assert.equal(CREDENTIAL_PROVIDER_ID, "credential");
});
