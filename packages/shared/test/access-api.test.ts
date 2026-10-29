import { beforeEach, describe, expect, it, vi } from "vitest";
const transport = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/api/client", () => transport);
import {
  getSecuritySummary,
  revokeSession,
  revokeOtherSessions,
  replaceTargetAccess,
  securityPath,
} from "../src/api/access";
describe("application-owned security API", () => {
  beforeEach(() => transport.request.mockReset().mockResolvedValue({}));
  it("preserves nullable profileless security fields without synthesizing a profile", async () => {
    const value = { id: null, name: null, email: null, portal_role: null, status: null };
    transport.request.mockResolvedValue(value);
    expect(await getSecuritySummary({ kind: "own" })).toBe(value);
  });
  it("rejects non-profile target IDs before making a request", () => {
    expect(() => securityPath({ kind: "super-admin", id: 0 })).toThrow("PORTAL_PROFILE_REQUIRED");
    expect(() => securityPath({ kind: "staff", id: NaN })).toThrow("PORTAL_PROFILE_REQUIRED");
    expect(transport.request).not.toHaveBeenCalled();
  });
  it("retains caller operation IDs and disables blanket transport retries for destructive commands", async () => {
    const command = {
      operation_id: "90d23786-c854-444c-a512-f2d65fa8ff45",
      reason: "Owner requested termination",
    };
    await revokeSession({ kind: "staff", id: 9 }, "opaque-session", command);
    await revokeOtherSessions(command);
    for (const [, options] of transport.request.mock.calls) {
      expect(options.noAutomaticRetry).toBe(true);
      expect(JSON.parse(options.body)).toEqual(command);
    }
  });
  it("sends complete overrides with an explicit version and no automatic retry", async () => {
    const body = {
      expected_version: 7,
      access_role_id: 3,
      overrides: [],
      reason: "Replace all explicit exceptions",
    };
    await replaceTargetAccess({ kind: "staff", id: 9 }, body);
    expect(transport.request).toHaveBeenCalledWith(
      "/admin/staff/9/access",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify(body),
        noAutomaticRetry: true,
      }),
    );
  });
});
