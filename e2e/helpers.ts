import { execFileSync } from "node:child_process";
import { resolve as resolvePath } from "node:path";
import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const E2E_PASSWORD = "TestingPassword12!";
export const BUYER_URL =
  process.env.BUYER_URL ?? process.env.E2E_BUYER_URL ?? "http://127.0.0.1:5173";
export const ADMIN_URL =
  process.env.ADMIN_URL ?? process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:5174";
export const SUPER_ADMIN_URL =
  process.env.SUPER_ADMIN_URL ?? process.env.E2E_SUPER_ADMIN_URL ?? "http://127.0.0.1:5175";
export const SUPER_ADMIN_OTP_EMAIL =
  process.env.TEST_SUPER_ADMIN_OTP_EMAIL ??
  process.env.SUPER_ADMIN_OTP_EMAIL ??
  "superadmin@example.com";
export const AUTH_URL = process.env.TEST_AUTH_URL ?? "http://127.0.0.1:3000";
export const API_URL = process.env.TEST_APP_URL ?? "http://127.0.0.1:8000";
export const MAILPIT_URL =
  process.env.TEST_MAILPIT_URL ?? `http://127.0.0.1:${process.env.TEST_MAILPIT_PORT ?? "58025"}`;
const OTP_RETRIEVAL = (
  process.env.E2E_OTP_SOURCE ??
  (process.env.E2E_AUTONOMOUS_OTP?.trim().toLowerCase() === "true" ? "logs" : undefined) ??
  process.env.E2E_OTP_RETRIEVAL ??
  "mailpit"
).toLowerCase();

type OtpSource = "mailpit" | "logs" | "auto";
const normalizedSource: OtpSource =
  OTP_RETRIEVAL === "logs" ? "logs" : OTP_RETRIEVAL === "auto" ? "auto" : "mailpit";

export async function browserSignIn(page: Page, portalUrl: string, email: string): Promise<void> {
  const isBuyerRoot = portalUrl.replace(/\/+$/, "") === BUYER_URL.replace(/\/+$/, "");
  await page.goto(isBuyerRoot ? `${portalUrl.replace(/\/+$/, "")}/?auth=login` : portalUrl);
  const identifier = page.getByLabel(/Email or mobile number|Business email/i);
  await identifier.fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: /Sign in(?: to portal)?/i }).click();
}

type PortalAuthState = "portal" | "verification" | "failed";

async function waitForPortalAuthState(page: Page, portalHeading: RegExp): Promise<PortalAuthState> {
  const verificationCode = page.getByLabel("Verification code", { exact: true });
  const sendButton = page.getByRole("button", { name: /Send verification code/i });
  const verificationHeading = page.getByRole("heading", {
    name: /Verify your identity|Check your email/i,
  });
  const overview = page.getByRole("heading", { name: portalHeading });
  const loginError = page.getByRole("alert");
  let settledState: PortalAuthState | "" = "";

  await expect
    .poll(
      async () => {
        if (await overview.isVisible()) settledState = "portal";
        else if (
          (await verificationCode.isVisible()) ||
          (await sendButton.isVisible()) ||
          (await verificationHeading.isVisible())
        ) {
          settledState = "verification";
        } else if (await loginError.isVisible()) settledState = "failed";
        else settledState = "";
        return settledState;
      },
      { timeout: 15_000 },
    )
    .toMatch(/^(portal|verification|failed)$/);
  return settledState as PortalAuthState;
}

async function completePortalEmailVerification(
  page: Page,
  email: string,
  purpose: string,
  requestedAfter: number,
  initialState?: PortalAuthState,
  existingMessageIds?: ReadonlySet<string>,
): Promise<void> {
  const state = initialState ?? (await waitForPortalAuthState(page, /Platform overview|Overview/i));
  if (state === "portal") return;
  if (state === "failed") throw new Error(`Portal sign-in failed for ${email}`);

  const sendButton = page.getByRole("button", { name: /Send verification code/i });
  const verificationCode = page.getByLabel("Verification code", { exact: true });
  if (await sendButton.isVisible()) await sendButton.click();
  await expect(verificationCode).toBeVisible();
  const code = await latestOtp(email, requestedAfter, purpose, existingMessageIds);
  const verify = page.getByRole("button", { name: /Verify and continue/i });
  await expect(
    purpose === "super-admin-email-verification" ? verificationCode : verify,
  ).toBeEnabled();
  await verificationCode.fill(code);
  await expect(verificationCode).toHaveValue(code);
  await verify.click();
}

export async function browserAdminSignIn(page: Page, email: string): Promise<void> {
  const existingMessageIds = await snapshotOtpMessageIds(email);
  const requestedAfter = Date.now() - 1_000;
  await browserSignIn(page, ADMIN_URL, email);
  const state = await waitForPortalAuthState(page, /Platform overview/i);
  await completePortalEmailVerification(
    page,
    email,
    "admin-email-verification",
    requestedAfter,
    state,
    existingMessageIds,
  );
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
}

export async function browserSuperAdminSignIn(page: Page, email: string): Promise<void> {
  const existingMessageIds = await snapshotOtpMessageIds(SUPER_ADMIN_OTP_EMAIL);
  const requestedAfter = Date.now() - 1_000;
  await browserSignIn(page, SUPER_ADMIN_URL, email);
  let state = await waitForPortalAuthState(page, /^Overview$/i);
  if (state === "failed") {
    await page.getByLabel("Password", { exact: true }).fill("TestingPassword13!");
    await page.getByRole("button", { name: /Sign in(?: to portal)?/i }).click();
    state = await waitForPortalAuthState(page, /^Overview$/i);
  }
  await completePortalEmailVerification(
    page,
    SUPER_ADMIN_OTP_EMAIL,
    "super-admin-email-verification",
    requestedAfter,
    state,
    existingMessageIds,
  );
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
}

export async function apiSignIn(request: APIRequestContext, email: string): Promise<void> {
  const testClientOctet =
    ([...email].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 250) + 1;
  const response = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
    headers: { Origin: BUYER_URL, "X-Forwarded-For": `192.0.2.${testClientOctet}` },
    data: { email, password: E2E_PASSWORD },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function accessToken(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${AUTH_URL}/api/auth/get-session`, {
    headers: { Origin: BUYER_URL },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const headerToken = response.headers()["set-auth-jwt"];
  const payload = await response.json();
  if (headerToken) return headerToken;
  if (typeof payload?.token === "string") return payload.token;
  throw new Error("No auth token available in /api/auth/get-session response");
}

function latestOtpFromLogs(recipient: string, requestedAfter: number, purpose?: string): string {
  const scriptPath = resolvePath(process.cwd(), "scripts", "read-test-otp.sh");
  const args = [scriptPath, recipient, purpose ?? "", String(requestedAfter)];
  return execFileSync(args[0], args.slice(1), {
    encoding: "utf8",
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** Snapshot before requesting an OTP: delivery timestamps can overlap successive logins. */
export async function snapshotOtpMessageIds(recipient: string): Promise<ReadonlySet<string>> {
  if (normalizedSource === "logs") return new Set();
  const response = await fetch(`${MAILPIT_URL}/api/v1/messages`);
  if (!response.ok) throw new Error("Unable to snapshot the isolated OTP mailbox");
  const list = (await response.json()) as {
    messages?: Array<{ ID: string; To?: Array<{ Address: string }> }>;
  };
  return new Set(
    (list.messages ?? [])
      .filter((item) => item.To?.some((address) => address.Address === recipient))
      .map((item) => item.ID),
  );
}

async function latestOtpFromMailPit(
  recipient: string,
  requestedAfter: number,
  timeoutMs = 10_000,
  existingMessageIds?: ReadonlySet<string>,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    if (listResponse.ok) {
      const list = (await listResponse.json()) as {
        messages?: Array<{
          ID: string;
          Created?: string;
          Subject?: string;
          To?: Array<{ Address: string }>;
        }>;
      };
      const message = list.messages?.find(
        (item) =>
          !existingMessageIds?.has(item.ID) &&
          Date.parse(item.Created ?? "") >= requestedAfter &&
          item.Subject?.toLowerCase().includes("verification code") &&
          item.To?.some((address) => address.Address === recipient),
      );
      if (message) {
        const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`);
        const detail = (await detailResponse.json()) as { Text?: string; HTML?: string };
        const code = `${detail.Text ?? ""} ${detail.HTML ?? ""}`.match(/\b\d{6}\b/)?.[0];
        if (code) return code;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No OTP arrived for ${recipient}`);
}

export async function latestOtp(
  recipient: string,
  requestedAfter: number,
  purpose?: string,
  existingMessageIds?: ReadonlySet<string>,
): Promise<string> {
  const deadline = Date.now() + 10_000;
  if (
    normalizedSource === "logs" ||
    (purpose === "buyer-phone-verification" && recipient.startsWith("+94"))
  ) {
    while (Date.now() < deadline) {
      try {
        const code = latestOtpFromLogs(recipient, requestedAfter, purpose);
        if (code) return code;
      } catch {
        // fall through so this call keeps polling on slow services
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`No traced OTP found for ${recipient}`);
  }

  if (normalizedSource === "mailpit") {
    return latestOtpFromMailPit(recipient, requestedAfter, 10_000, existingMessageIds);
  }

  while (Date.now() < deadline) {
    try {
      const code = latestOtpFromLogs(recipient, requestedAfter, purpose);
      if (code) return code;
    } catch {
      // no-op
    }
    try {
      const remaining = Math.max(500, deadline - Date.now());
      return await latestOtpFromMailPit(recipient, requestedAfter, remaining, existingMessageIds);
    } catch {
      // continue polling both paths
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No OTP found for ${recipient}`);
}

export async function latestPasswordResetLink(
  recipient: string,
  requestedAfter: number,
): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    if (listResponse.ok) {
      const list = (await listResponse.json()) as {
        messages?: Array<{
          ID: string;
          Created?: string;
          Subject?: string;
          To?: Array<{ Address: string }>;
        }>;
      };
      const message = list.messages?.find(
        (item) =>
          Date.parse(item.Created ?? "") >= requestedAfter &&
          item.Subject?.toLowerCase().includes("reset your alpha trade centre password") &&
          item.To?.some((address) => address.Address === recipient),
      );
      if (message) {
        const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`);
        const detail = (await detailResponse.json()) as { Text?: string; HTML?: string };
        const content = `${detail.Text ?? ""} ${detail.HTML ?? ""}`.replaceAll("&amp;", "&");
        const link = content.match(
          /https?:\/\/[^\s"'<>]+\/api\/auth\/reset-password\/[^\s"'<>]+/,
        )?.[0];
        if (link) {
          const providerLink = new URL(link);
          // The isolated stack publishes auth on a configurable host port,
          // while Better Auth correctly generates links from its container
          // base URL. Preserve the signed path/query and navigate through the
          // externally reachable test origin.
          return new URL(`${providerLink.pathname}${providerLink.search}`, AUTH_URL).toString();
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No password reset link arrived for ${recipient}`);
}

export function testDatabaseSql(statement: string): string {
  const localDatabaseUrl = process.env.TEST_DATABASE_PSQL_URL;
  if (localDatabaseUrl) {
    return execFileSync("psql", [localDatabaseUrl, "-Atc", statement], {
      cwd: process.cwd(),
      encoding: "utf8",
    }).trim();
  }
  return execFileSync(
    "docker",
    [
      "compose",
      "-f",
      "docker-compose.test.yml",
      "exec",
      "-T",
      "test-db",
      "psql",
      "-U",
      "alphatrade_test",
      "-d",
      "alphatrade_test",
      "-Atc",
      statement,
    ],
    { cwd: process.cwd(), encoding: "utf8" },
  ).trim();
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

export function signTestJwt(
  payload: Record<string, unknown>,
  kid: string,
  privateJwk: JsonWebKey,
): string {
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid, typ: "JWT" })).toString(
    "base64url",
  );
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = `${header}.${body}`;
  const signature = sign(
    null,
    Buffer.from(signingInput),
    createPrivateKey({ key: privateJwk, format: "jwk" }),
  ).toString("base64url");
  return `${signingInput}.${signature}`;
}

export function addRotatedAuthSigningKey(): { kid: string; privateJwk: JsonWebKey } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicJwk = publicKey.export({ format: "jwk" });
  const privateJwk = privateKey.export({ format: "jwk" });
  const kid = randomUUID();
  const sql = `INSERT INTO auth_jwks (id,public_key,private_key,created_at) VALUES ('${kid}','${JSON.stringify(publicJwk)}','${JSON.stringify(privateJwk)}',NOW())`;
  testDatabaseSql(sql);
  return { kid, privateJwk };
}

export function removeAuthSigningKey(kid: string): void {
  if (!/^[0-9a-f-]{36}$/.test(kid)) throw new Error("Unexpected signing-key identifier");
  testDatabaseSql(`DELETE FROM auth_jwks WHERE id='${kid}'`);
}
