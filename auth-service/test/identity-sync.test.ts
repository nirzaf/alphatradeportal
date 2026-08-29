import assert from "node:assert/strict";
import test from "node:test";
import { syncPortalIdentity, syncPortalIdentityWithRetry } from "../src/identity-sync.js";

test("syncPortalIdentity updates verified email and phone for the linked buyer", async () => {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const database = {
    query: async (text: string, values: unknown[] = []) => {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };

  await syncPortalIdentity(database, {
    id: "auth-1",
    email: " Buyer@Example.COM ",
    phoneNumber: "0712345678",
  });

  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].values, ["buyer@example.com", "auth-1"]);
  assert.match(queries[0].text, /role='buyer'/);
  assert.deepEqual(queries[1].values, ["0712345678", "auth-1"]);
  assert.match(queries[1].text, /IS DISTINCT FROM/);
});

test("syncPortalIdentity never copies synthetic phone emails", async () => {
  const queries: string[] = [];
  const database = {
    query: async (text: string) => {
      queries.push(text);
      return { rowCount: 1 };
    },
  };

  await syncPortalIdentity(database, { id: "auth-2", email: "0712345678@phone.invalid" });

  assert.equal(queries.length, 0);
});

test("syncPortalIdentityWithRetry observes transient failures and recovers", async () => {
  let attempts = 0;
  const failures: number[] = [];
  const database = {
    query: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary database failure");
      return { rowCount: 1 };
    },
  };

  const recovered = await syncPortalIdentityWithRetry(
    database,
    { id: "auth-retry", email: "verified@example.com" },
    (_error, attempt) => failures.push(attempt),
  );

  assert.equal(recovered, true);
  assert.equal(attempts, 2);
  assert.deepEqual(failures, [1]);
});
