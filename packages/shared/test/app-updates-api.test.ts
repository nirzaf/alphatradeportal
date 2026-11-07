import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getAppUpdateState, requestAppUpdate } from "../src/api/app-updates";

describe("app update API", () => {
  beforeEach(() => request.mockReset());

  it("loads the authenticated portal update state", async () => {
    const state = { target: { deploymentGeneration: "release-1" }, request: null };
    request.mockResolvedValue(state);

    await expect(getAppUpdateState()).resolves.toBe(state);
    expect(request).toHaveBeenCalledWith("/app-updates/state");
  });

  it("posts the expected deployment generation and forwards cancellation", async () => {
    const signal = new AbortController().signal;
    const accepted = { requestRecorded: true };
    request.mockResolvedValue(accepted);

    await expect(requestAppUpdate("release-1", signal)).resolves.toBe(accepted);
    expect(request).toHaveBeenCalledWith("/app-updates/request", {
      method: "POST",
      body: JSON.stringify({ expectedDeploymentGeneration: "release-1" }),
      signal,
    });
  });
});
