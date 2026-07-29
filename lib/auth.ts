import { NextRequest } from "next/server";

/**
 * Issue 1 fix: Gate all API routes with a demo token.
 * Set PORTAL_READ_TOKEN in .env (any non-empty string works for the prototype).
 * The client passes the token via the x-alpha-demo-token header.
 */
export function isAuthorized(req: NextRequest): boolean {
  const token = process.env.PORTAL_READ_TOKEN;
  // If the env var is not configured, allow through (dev with no .env).
  if (!token) return true;
  return req.headers.get("x-alpha-demo-token") === token;
}
