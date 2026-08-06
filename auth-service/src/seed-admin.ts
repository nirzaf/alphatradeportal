import { config } from "./config.js";
import { database } from "./auth.js";
import { hashPassword } from "better-auth/crypto";

const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SEED_ADMIN_PASSWORD;
const name = process.env.SEED_ADMIN_NAME ?? "System Administrator";

if (!email || !password) throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required");

const existing = await database.query<{ id: string }>("SELECT id FROM auth_users WHERE email = $1", [email]);
const userId = existing.rows[0]?.id ?? crypto.randomUUID();
if (!existing.rows[0]) {
  await database.query(
    "INSERT INTO auth_users (id, name, email, email_verified, created_at, updated_at) VALUES ($1,$2,$3,true,NOW(),NOW())",
    [userId, name, email],
  );
}
const passwordHash = await hashPassword(password);
// auth_accounts has no unique constraint on (provider_id, account_id), so
// replace any existing credential account to keep the seed idempotent.
await database.query("DELETE FROM auth_accounts WHERE user_id = $1 AND provider_id = 'credential'", [userId]);
await database.query(
  "INSERT INTO auth_accounts (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES ($1,$2,$3,'credential',$4,NOW(),NOW())",
  [crypto.randomUUID(), userId, userId, passwordHash],
);
console.log(JSON.stringify({ authUserId: userId, email, environment: config.environment }));
await database.end();
