import { request } from "@alphatrade/shared/api";
import { expect, it, vi } from "vitest";
import {
  cancelWhatsAppCampaign,
  commitWhatsAppCampaign,
  getWhatsAppCampaign,
  getWhatsAppCampaigns,
  previewWhatsAppCampaign,
} from "@/api/whatsapp";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn() }));

it("keeps explicit campaign writes replayable with the exact reviewed request", async () => {
  const signal = new AbortController().signal;
  const path = "/admin/whatsapp/campaigns";
  const ids = { operation_id: "operation", revision_id: "revision" };
  const command = { ...ids, preview: "fixture-review", reason: "Reviewed fixture campaign" };
  await previewWhatsAppCampaign(ids, signal);
  expect(request).toHaveBeenLastCalledWith(`${path}/preview`, {
    method: "POST",
    body: JSON.stringify(ids),
    signal,
    noAutomaticRetry: true,
  });
  await commitWhatsAppCampaign(command);
  await commitWhatsAppCampaign(command);
  const write = [path, { method: "POST", body: JSON.stringify(command), noAutomaticRetry: true }];
  expect(request).toHaveBeenNthCalledWith(2, ...write);
  expect(request).toHaveBeenNthCalledWith(3, ...write);
  await getWhatsAppCampaigns(25, signal);
  expect(request).toHaveBeenLastCalledWith(`${path}?offset=25&limit=25`, {
    signal,
    noAutomaticRetry: true,
  });
  await getWhatsAppCampaign("campaign/id", signal);
  expect(request).toHaveBeenLastCalledWith(`${path}/campaign%2Fid`, {
    signal,
    noAutomaticRetry: true,
  });
  await cancelWhatsAppCampaign("campaign/id");
  expect(request).toHaveBeenLastCalledWith(`${path}/campaign%2Fid/cancel`, {
    method: "POST",
    noAutomaticRetry: true,
  });
});

it("keeps inbox cursor encoding and exact pilot write semantics", async () => {
  const { getWhatsAppConversations, getWhatsAppMessages, queueWhatsAppPilot } =
    await import("@/api/whatsapp");
  const signal = new AbortController().signal;
  await getWhatsAppConversations(signal);
  expect(request).toHaveBeenLastCalledWith("/admin/whatsapp/conversations?paged=true", {
    signal,
    noAutomaticRetry: true,
  });
  await getWhatsAppConversations(signal, "cursor+value=", "mine");
  expect(request).toHaveBeenLastCalledWith(
    "/admin/whatsapp/conversations?paged=true&cursor=cursor%2Bvalue%3D&assignment=mine",
    { signal, noAutomaticRetry: true },
  );
  await getWhatsAppMessages("thread/id", signal, "cursor+value=");
  expect(request).toHaveBeenLastCalledWith(
    "/admin/whatsapp/conversations/thread%2Fid/messages?paged=true&cursor=cursor%2Bvalue%3D",
    { signal, noAutomaticRetry: true },
  );
  const command = {
    operation_id: "operation",
    recipient_id: "recipient",
    review_id: "review",
    expected_mapping_version: 1,
  };
  await queueWhatsAppPilot(command);
  expect(request).toHaveBeenLastCalledWith("/admin/whatsapp/test-message", {
    method: "POST",
    body: JSON.stringify(command),
    noAutomaticRetry: true,
  });
});
