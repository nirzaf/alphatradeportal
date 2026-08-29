type PortalDatabase = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

export async function syncPortalIdentityWithRetry(
  database: PortalDatabase,
  identity: { id: string; email?: string | null; phoneNumber?: string | null },
  onFailure: (error: unknown, attempt: number) => void = () => undefined,
) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await syncPortalIdentity(database, identity);
      return true;
    } catch (error) {
      onFailure(error, attempt);
      if (attempt === 3) return false;
    }
  }
  return false;
}

export async function syncPortalIdentity(
  database: PortalDatabase,
  identity: { id: string; email?: string | null; phoneNumber?: string | null },
) {
  const email = typeof identity.email === "string" ? identity.email.trim().toLowerCase() : "";
  const phone = typeof identity.phoneNumber === "string" ? identity.phoneNumber.trim() : "";
  if (email && !email.endsWith("@phone.invalid"))
    await database.query(
      "UPDATE portal_users SET email=$1 WHERE auth_user_id=$2 AND role='buyer' AND (email IS DISTINCT FROM $1)",
      [email, identity.id],
    );
  if (phone)
    await database.query(
      "UPDATE portal_users SET phone=$1 WHERE auth_user_id=$2 AND role='buyer' AND (phone IS DISTINCT FROM $1)",
      [phone, identity.id],
    );
}
