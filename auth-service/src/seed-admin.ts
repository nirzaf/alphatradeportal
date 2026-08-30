import { config } from "./config.js";
import { database } from "./auth.js";
import { hashPassword } from "better-auth/crypto";
import { credentialAccountIdentity } from "./account-identity.js";

async function seedIdentity(prefix: "ADMIN" | "SUPER_ADMIN" | "BUYER", fallbackName: string) {
  const email = process.env[`SEED_${prefix}_EMAIL`]?.trim().toLowerCase();
  const password = process.env[`SEED_${prefix}_PASSWORD`];
  const name = process.env[`SEED_${prefix}_NAME`] ?? fallbackName;
  if (!email || !password) {
    if (prefix === "SUPER_ADMIN" || prefix === "BUYER") return;
    throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required");
  }
  const existing = await database.query<{ id: string }>(
    "SELECT id FROM auth_users WHERE email = $1",
    [email],
  );
  const userId = existing.rows[0]?.id ?? crypto.randomUUID();
  if (!existing.rows[0]) {
    await database.query(
      "INSERT INTO auth_users (id, name, email, email_verified, created_at, updated_at) VALUES ($1,$2,$3,true,NOW(),NOW())",
      [userId, name, email],
    );
  }
  const passwordHash = await hashPassword(password);
  const accountIdentity = credentialAccountIdentity(userId);
  await database.query(
    "DELETE FROM auth_accounts WHERE user_id = $1 AND provider_id = 'credential'",
    [userId],
  );
  await database.query(
    "INSERT INTO auth_accounts (id, user_id, account_id, provider_id, issuer, password, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())",
    [
      crypto.randomUUID(),
      userId,
      accountIdentity.accountId,
      accountIdentity.providerId,
      accountIdentity.issuer,
      passwordHash,
    ],
  );
  console.log(JSON.stringify({ authUserId: userId, email, environment: config.environment }));
}

if (process.env.SEED_ONLY_SUPER_ADMIN !== "true") {
  await seedIdentity("ADMIN", "System Administrator");
  if (process.env.SEED_INCLUDE_DEMO_DATA === "true") {
    await seedIdentity("BUYER", "Staging Buyer");
  }
}
await seedIdentity("SUPER_ADMIN", "Super Administrator");
await database.end();
