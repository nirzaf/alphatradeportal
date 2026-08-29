import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getBusinessContent } from "../src/api/businessContent";

describe("business content API", () => {
  beforeEach(() => request.mockReset());

  it("retains the compatibility no-argument request shape", async () => {
    request.mockResolvedValue({ content: {} });

    await getBusinessContent();
    expect(request).toHaveBeenCalledWith("/business-content");
  });

  it("forwards an abort signal to the shared client", async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValue({ content: {} });

    await getBusinessContent(signal);
    expect(request).toHaveBeenCalledWith("/business-content", { signal });
  });
});
