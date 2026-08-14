import { execFileSync } from "node:child_process";
import { createPrivateKey, generateKeyPairSync, randomUUID, sign, type JsonWebKey } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const E2E_PASSWORD = "TestingPassword12!";
export const BUYER_URL = "http://127.0.0.1:5173";
export const ADMIN_URL = "http://127.0.0.1:5174";
export const AUTH_URL = process.env.TEST_AUTH_URL ?? "http://127.0.0.1:3000";
export const API_URL = process.env.TEST_APP_URL ?? "http://127.0.0.1:8000";
export const MAILPIT_URL = `http://127.0.0.1:${process.env.TEST_MAILPIT_PORT ?? "58025"}`;

export async function browserSignIn(page: Page, portalUrl: string, email: string): Promise<void> {
  await page.goto(portalUrl);
  const identifier = page.getByLabel(/Email or mobile number|Business email/i);
  await identifier.fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: /Sign in(?: to portal)?/i }).click();
}

export async function apiSignIn(request: APIRequestContext, email: string): Promise<void> {
  const testClientOctet = [...email].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 250 + 1;
  const response = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
    headers: { Origin: BUYER_URL, "X-Forwarded-For": `192.0.2.${testClientOctet}` },
    data: { email, password: E2E_PASSWORD },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function accessToken(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${AUTH_URL}/api/auth/get-session`, { headers: { Origin: BUYER_URL } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const headerToken = response.headers()["set-auth-jwt"];
  const payload = await response.json();
  if (headerToken) return headerToken;
  if (typeof payload?.token === "string") return payload.token;
  throw new Error("No auth token available in /api/auth/get-session response");
}

export async function latestOtp(recipient: string, requestedAfter: number): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    if (listResponse.ok) {
      const list = await listResponse.json() as {
        messages?: Array<{
          ID: string;
          Created?: string;
          Subject?: string;
          To?: Array<{ Address: string }>;
        }>;
      };
      const message = list.messages?.find(item =>
        Date.parse(item.Created ?? "") >= requestedAfter
        && item.Subject?.toLowerCase().includes("verification code")
        && item.To?.some(address => address.Address === recipient)
      );
      if (message) {
        const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`);
        const detail = await detailResponse.json() as { Text?: string; HTML?: string };
        const code = `${detail.Text ?? ""} ${detail.HTML ?? ""}`.match(/\b\d{6}\b/)?.[0];
        if (code) return code;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No OTP arrived for ${recipient}`);
}

export async function latestPasswordResetLink(recipient: string, requestedAfter: number): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    if (listResponse.ok) {
      const list = await listResponse.json() as {
        messages?: Array<{
          ID: string;
          Created?: string;
          Subject?: string;
          To?: Array<{ Address: string }>;
        }>;
      };
      const message = list.messages?.find(item =>
        Date.parse(item.Created ?? "") >= requestedAfter
        && item.Subject?.toLowerCase().includes("reset your alpha trade centre password")
        && item.To?.some(address => address.Address === recipient)
      );
      if (message) {
        const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`);
        const detail = await detailResponse.json() as { Text?: string; HTML?: string };
        const content = `${detail.Text ?? ""} ${detail.HTML ?? ""}`.replaceAll("&amp;", "&");
        const link = content.match(/https?:\/\/[^\s"'<>]+\/api\/auth\/reset-password\/[^\s"'<>]+/)?.[0];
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
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No password reset link arrived for ${recipient}`);
}

function testDatabaseSql(statement: string): string {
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
      "compose", "-f", "docker-compose.test.yml", "exec", "-T", "test-db",
      "psql", "-U", "alphatrade_test", "-d", "alphatrade_test", "-Atc", statement,
    ],
    { cwd: process.cwd(), encoding: "utf8" },
  ).trim();
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as Record<string, unknown>;
}

export function signTestJwt(payload: Record<string, unknown>, kid: string, privateJwk: JsonWebKey): string {
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid, typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = `${header}.${body}`;
  const signature = sign(null, Buffer.from(signingInput), createPrivateKey({ key: privateJwk, format: "jwk" })).toString("base64url");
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
