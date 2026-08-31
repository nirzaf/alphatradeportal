import { auth, database } from "./auth.js";
import { assertAuthJwtCapability } from "./auth-factory.js";
import { normalizeSriLankanMobile } from "./phone.js";

await database.query(
  `ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS "mfaVerifiedAt" TIMESTAMPTZ`,
);
await database.query(
  `ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS "superAdminVerifiedAt" TIMESTAMPTZ`,
);
await database.query(`
  CREATE TABLE IF NOT EXISTS auth_super_admin_challenges (
    id VARCHAR(64) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    session_id VARCHAR(64) NOT NULL,
    code_hash VARCHAR(128) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`);
await database.query(
  `CREATE INDEX IF NOT EXISTS ix_auth_super_admin_challenges_session ON auth_super_admin_challenges(session_id, created_at DESC)`,
);

type LegacyBuyerPhone = { auth_user_id: string; phone: string | null };
const legacyBuyers = await database.query<LegacyBuyerPhone>(`
  SELECT p.auth_user_id, p.phone
  FROM portal_users p
  JOIN auth_users a ON a.id=p.auth_user_id
  WHERE p.role='buyer' AND p.auth_user_id IS NOT NULL AND a.phone_number IS NULL
`);
const candidates = legacyBuyers.rows
  .map((row) => ({ ...row, normalized: row.phone ? normalizeSriLankanMobile(row.phone) : null }))
  .filter((row): row is LegacyBuyerPhone & { normalized: string } => Boolean(row.normalized));
const candidateCounts = new Map<string, number>();
for (const candidate of candidates) {
  candidateCounts.set(candidate.normalized, (candidateCounts.get(candidate.normalized) ?? 0) + 1);
}
const existingPhones = new Set(
  (
    await database.query<{ phone_number: string }>(
      "SELECT phone_number FROM auth_users WHERE phone_number IS NOT NULL",
    )
  ).rows.map((row) => row.phone_number),
);
let migratedPhones = 0;
let duplicatePhones = 0;
let alreadyUsedPhones = 0;
for (const candidate of candidates) {
  const isUniqueCandidate = candidateCounts.get(candidate.normalized) === 1;
  if (!isUniqueCandidate) {
    duplicatePhones += 1;
    continue;
  }
  if (existingPhones.has(candidate.normalized)) {
    alreadyUsedPhones += 1;
    continue;
  }
  await database.query(
    "UPDATE auth_users SET phone_number=$1, phone_number_verified=false, updated_at=NOW() WHERE id=$2 AND phone_number IS NULL",
    [candidate.normalized, candidate.auth_user_id],
  );
  await database.query("UPDATE portal_users SET phone=$1 WHERE auth_user_id=$2", [
    candidate.normalized,
    candidate.auth_user_id,
  ]);
  existingPhones.add(candidate.normalized);
  migratedPhones += 1;
}
const missingOrInvalidPhones = legacyBuyers.rows.length - candidates.length;
console.info(
  `Buyer phone backfill: ${migratedPhones} migrated; ${missingOrInvalidPhones} missing/invalid, ` +
    `${duplicatePhones} duplicate, ${alreadyUsedPhones} already used`,
);
// Provision and exercise Better Auth's lazily created key once at the explicit
// migration boundary so health polling never needs to mutate JWKS state.
await assertAuthJwtCapability(auth);
await database.end();
