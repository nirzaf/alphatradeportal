import { database } from "./auth.js";
import { CREDENTIAL_ACCOUNT_ISSUER, CREDENTIAL_PROVIDER_ID } from "./account-identity.js";

type CountRow = { count: string };
type ProviderRow = { provider_id: string; account_count: string };

const client = await database.connect();

try {
  await client.query("BEGIN");
  const tableResult = await client.query<{ exists: boolean }>(
    "SELECT to_regclass('public.auth_accounts') IS NOT NULL AS exists",
  );

  if (!tableResult.rows[0]?.exists) {
    await client.query("COMMIT");
    console.info(
      "Better Auth account identity migration: fresh database; schema CLI will create it",
    );
  } else {
    await client.query("LOCK TABLE auth_accounts IN ACCESS EXCLUSIVE MODE");

    const providers = await client.query<ProviderRow>(
      `SELECT provider_id, COUNT(*)::text AS account_count
       FROM auth_accounts
       GROUP BY provider_id
       ORDER BY provider_id`,
    );
    const unsupportedProviders = providers.rows.filter(
      (row) => row.provider_id !== CREDENTIAL_PROVIDER_ID,
    );
    if (unsupportedProviders.length > 0) {
      throw new Error(
        `Account identity migration refused unexpected providers: ${unsupportedProviders
          .map((row) => `${row.provider_id} (${row.account_count})`)
          .join(", ")}`,
      );
    }

    const duplicateCredentials = await client.query<CountRow>(
      `SELECT COUNT(*)::text AS count
       FROM (
         SELECT user_id
         FROM auth_accounts
         WHERE provider_id = $1
         GROUP BY user_id
         HAVING COUNT(*) > 1
       ) duplicates`,
      [CREDENTIAL_PROVIDER_ID],
    );
    if (Number(duplicateCredentials.rows[0]?.count ?? 0) > 0) {
      throw new Error("Account identity migration refused duplicate credential accounts");
    }

    await client.query("ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS issuer VARCHAR(255)");
    const backfill = await client.query(
      `UPDATE auth_accounts
       SET issuer = $1, account_id = user_id, updated_at = NOW()
       WHERE provider_id = $2
         AND (issuer IS DISTINCT FROM $1 OR account_id IS DISTINCT FROM user_id)`,
      [CREDENTIAL_ACCOUNT_ISSUER, CREDENTIAL_PROVIDER_ID],
    );

    const invalidIdentities = await client.query<CountRow>(
      `SELECT COUNT(*)::text AS count
       FROM auth_accounts
       WHERE issuer IS NULL OR issuer = '' OR account_id IS NULL OR account_id = ''`,
    );
    if (Number(invalidIdentities.rows[0]?.count ?? 0) > 0) {
      throw new Error("Account identity migration left incomplete account identities");
    }

    const collisions = await client.query<CountRow>(
      `SELECT COUNT(*)::text AS count
       FROM (
         SELECT issuer, account_id
         FROM auth_accounts
         GROUP BY issuer, account_id
         HAVING COUNT(*) > 1
       ) duplicates`,
    );
    if (Number(collisions.rows[0]?.count ?? 0) > 0) {
      throw new Error("Account identity migration refused issuer/account ID collisions");
    }

    // Better Auth 1.7.3+ stopped writing account.issuer. Keep the historical
    // values readable for repository-owned credential lookups, but make the
    // column nullable as required by the 1.7 upgrade guide. PostgreSQL applies
    // this default when Better Auth omits the field for new credential rows.
    await client.query(
      "ALTER TABLE auth_accounts ALTER COLUMN issuer SET DEFAULT 'local:credential'",
    );
    await client.query("ALTER TABLE auth_accounts ALTER COLUMN issuer DROP NOT NULL");
    // 1.7.3 restored providerId/accountId as the account key. Remove the
    // temporary 1.7.0-1.7.2 issuer/accountId index created by the old release.
    await client.query("DROP INDEX IF EXISTS auth_accounts_issuer_account_id_uidx");
    await client.query("COMMIT");
    console.info(
      `Better Auth account identity migration: ${backfill.rowCount ?? 0} credential account(s) backfilled`,
    );
  }
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await database.end();
}
