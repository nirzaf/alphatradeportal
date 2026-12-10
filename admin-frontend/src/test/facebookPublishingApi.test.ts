import {
  completeFacebookOAuth,
  disconnectFacebookPage,
  getFacebookPublication,
  listFacebookPublicationHistory,
  listFacebookOAuthCandidates,
  listFacebookPages,
  publishFacebookPage,
  startFacebookOAuth,
} from "@/api/facebookPublishing";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.hoisted(() => vi.fn());

vi.mock("@alphatrade/shared/api", () => ({ request: requestMock }));

describe("Facebook publishing API client", () => {
  beforeEach(() => requestMock.mockReset());

  it("uses authenticated, non-retrying requests for Facebook operations", async () => {
    await listFacebookPages();
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/pages", { signal: undefined });

    await startFacebookOAuth();
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/oauth/start", {
      method: "POST",
      body: "{}",
      noAutomaticRetry: true,
    });

    await listFacebookOAuthCandidates("handoff");
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/oauth/candidates", {
      method: "POST",
      body: JSON.stringify({ handoffCode: "handoff" }),
      noAutomaticRetry: true,
    });

    await completeFacebookOAuth("handoff", "123");
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/oauth/complete", {
      method: "POST",
      body: JSON.stringify({ handoffCode: "handoff", pageId: "123" }),
      noAutomaticRetry: true,
    });

    await disconnectFacebookPage("123/4");
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/pages/123%2F4", {
      method: "DELETE",
      noAutomaticRetry: true,
    });

    await getFacebookPublication("123", "revision-1");
    expect(requestMock).toHaveBeenLastCalledWith(
      "/admin/facebook/publications/revision-1?pageId=123",
      { signal: undefined },
    );

    await listFacebookPublicationHistory({ limit: 25, offset: 50 });
    expect(requestMock).toHaveBeenLastCalledWith(
      "/admin/facebook/publications?limit=25&offset=50",
      { signal: undefined },
    );

    const publish = {
      operationId: "operation-1",
      pageId: "123",
      revisionId: "revision-1",
      language: "en" as const,
    };
    await publishFacebookPage(publish);
    expect(requestMock).toHaveBeenLastCalledWith("/admin/facebook/publish", {
      method: "POST",
      body: JSON.stringify(publish),
      noAutomaticRetry: true,
    });
    expect(requestMock).toHaveBeenCalledTimes(8);
  });
});
