export const CREDENTIAL_PROVIDER_ID = "credential";
export const CREDENTIAL_ACCOUNT_ISSUER = "local:credential";

export function credentialAccountIdentity(userId: string) {
  return {
    accountId: userId,
    issuer: CREDENTIAL_ACCOUNT_ISSUER,
    providerId: CREDENTIAL_PROVIDER_ID,
  } as const;
}
