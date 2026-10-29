import { beforeEach, describe, expect, it, vi } from "vitest";
const transport = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@alphatrade/shared/api", () => ({ request: transport.request }));
import {
  listAccessRoles,
  getAccessRole,
  getPermissionCatalog,
  createAccessRole,
  patchAccessRole,
  archiveAccessRole,
} from "@/api/access";
describe("Super Admin access-role transport", () => {
  beforeEach(() => transport.request.mockReset().mockResolvedValue({}));
  it("bounds list filters and uses the catalog/read endpoints", async () => {
    await listAccessRoles();
    expect(transport.request).toHaveBeenLastCalledWith(
      "/super-admin/access/roles?page=1&limit=10&search=&archived=false",
      { signal: undefined },
    );
    const controller = new AbortController();
    await listAccessRoles(
      { page: 2, search: "catalog & reports", base_role: "admin", archived: true, limit: 25 },
      controller.signal,
    );
    expect(transport.request).toHaveBeenLastCalledWith(
      "/super-admin/access/roles?page=2&limit=25&search=catalog+%26+reports&archived=true&base_role=admin",
      { signal: controller.signal },
    );
    await getAccessRole(3, controller.signal);
    expect(transport.request).toHaveBeenLastCalledWith("/super-admin/access/roles/3", {
      signal: controller.signal,
    });
    await getPermissionCatalog(controller.signal);
    expect(transport.request).toHaveBeenLastCalledWith("/super-admin/access/permissions", {
      signal: controller.signal,
    });
  });
  it("uses create for clones and versioned guarded updates/archive without blind transport retries", async () => {
    const body = {
      name: "Limited catalog",
      base_role: "catalog_staff" as const,
      description: "Metadata role",
      permissions: ["catalog.read"],
      reason: "Create a bounded custom access role",
    };
    await createAccessRole(body);
    expect(transport.request).toHaveBeenLastCalledWith("/super-admin/access/roles", {
      method: "POST",
      body: JSON.stringify(body),
      noAutomaticRetry: true,
    });
    const { base_role: _base, ...changes } = body;
    await patchAccessRole(3, { ...changes, expected_version: 4 });
    expect(transport.request).toHaveBeenLastCalledWith(
      "/super-admin/access/roles/3",
      expect.objectContaining({
        method: "PATCH",
        noAutomaticRetry: true,
        body: JSON.stringify({ ...changes, expected_version: 4 }),
      }),
    );
    await archiveAccessRole(3, {
      expected_version: 5,
      reason: "Archive after removing all assignments",
    });
    expect(transport.request).toHaveBeenLastCalledWith(
      "/super-admin/access/roles/3/archive",
      expect.objectContaining({ method: "POST", noAutomaticRetry: true }),
    );
  });
});
