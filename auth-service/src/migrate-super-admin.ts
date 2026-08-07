import { database } from "./auth.js";

await database.query(`ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMPTZ`);
await database.query(`ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS super_admin_verified_at TIMESTAMPTZ`);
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
await database.query(`CREATE INDEX IF NOT EXISTS ix_auth_super_admin_challenges_session ON auth_super_admin_challenges(session_id, created_at DESC)`);
await database.end();
