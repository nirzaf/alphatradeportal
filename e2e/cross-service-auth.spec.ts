import { expect, request as playwrightRequest, test } from "@playwright/test";
import {
  ADMIN_URL,
  API_URL,
  AUTH_URL,
  accessToken,
  addRotatedAuthSigningKey,
  apiSignIn,
  decodeJwtPayload,
  latestOtp,
  removeAuthSigningKey,
  signTestJwt,
} from "./helpers";

test("@smoke cookie session issues a JWT accepted by FastAPI", async () => {
  const session = await playwrightRequest.newContext();
  await apiSignIn(session, "buyer@e2e.example.com");
  const token = await accessToken(session);

  const profile = await session.get(`${API_URL}/api/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(profile.status()).toBe(200);
  expect((await profile.json()).email).toBe("buyer@e2e.example.com");
  await session.dispose();
});

test("@regression unfamiliar signing keys refresh JWKS and invalid claims remain rejected", async () => {
  const session = await playwrightRequest.newContext();
  await apiSignIn(session, "buyer@e2e.example.com");
  const originalToken = await accessToken(session);
  const originalClaims = decodeJwtPayload(originalToken);

  const primed = await session.get(`${API_URL}/api/users/me`, {
    headers: { Authorization: `Bearer ${originalToken}` },
  });
  expect(primed.status()).toBe(200);

  const rotatedKey = addRotatedAuthSigningKey();
  try {
    const rotatedToken = signTestJwt(originalClaims, rotatedKey.kid, rotatedKey.privateJwk);
    const refreshed = await session.get(`${API_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${rotatedToken}` },
    });
    expect(refreshed.status()).toBe(200);

    const expired = signTestJwt(
      { ...originalClaims, exp: Math.floor(Date.now() / 1000) - 60 },
      rotatedKey.kid,
      rotatedKey.privateJwk,
    );
    const wrongIssuer = signTestJwt(
      { ...originalClaims, iss: "https://wrong-issuer.test" },
      rotatedKey.kid,
      rotatedKey.privateJwk,
    );
    for (const token of [expired, wrongIssuer]) {
      const rejected = await session.get(`${API_URL}/api/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(rejected.status()).toBe(401);
    }
  } finally {
    removeAuthSigningKey(rotatedKey.kid);
  }
  await session.dispose();
});

for (const status of ["suspended", "disabled"] as const) {
  test(`@regression ${status} buyer is rejected despite a valid JWT`, async () => {
    const session = await playwrightRequest.newContext();
    await apiSignIn(session, `${status}@e2e.example.com`);
    const token = await accessToken(session);
    const portal = await session.get(`${API_URL}/api/portal`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(portal.status()).toBe(403);
    await session.dispose();
  });
}

test("@smoke admin email OTP elevates the session and JWT", async () => {
  const session = await playwrightRequest.newContext({ extraHTTPHeaders: { Origin: ADMIN_URL } });
  await apiSignIn(session, "admin@e2e.example.com");

  const beforeToken = await accessToken(session);
  const denied = await session.get(`${API_URL}/api/admin/buyers`, {
    headers: { Authorization: `Bearer ${beforeToken}` },
  });
  expect(denied.status()).toBe(403);

  const adminOtpRequestedAfter = Date.now() - 1_000;
  const requestOtp = await session.post(`${AUTH_URL}/api/auth/admin/request-otp`);
  expect(requestOtp.status()).toBe(200);
  const code = await latestOtp(
    "admin@e2e.example.com",
    adminOtpRequestedAfter,
    "admin-email-verification",
  );

  const invalid = await session.post(`${AUTH_URL}/api/auth/admin/verify-otp`, {
    data: { code: "000000" },
  });
  expect(invalid.status()).toBe(403);
  const verified = await session.post(`${AUTH_URL}/api/auth/admin/verify-otp`, { data: { code } });
  expect(verified.status()).toBe(200);

  const elevatedToken = await accessToken(session);
  const allowed = await session.get(`${API_URL}/api/admin/buyers`, {
    headers: { Authorization: `Bearer ${elevatedToken}` },
  });
  expect(allowed.status()).toBe(200);
  await session.dispose();
});
