import { request } from "@alphatrade/shared/api";
import type { components } from "@alphatrade/shared/api/generated";

export type WhatsAppConnection = components["schemas"]["ConnectionStatus"];
export type WhatsAppTemplates = components["schemas"]["TemplateInventory"];
export type WhatsAppAnalytics = components["schemas"]["ChannelAnalytics"];

export function getWhatsAppAnalytics(days: number, signal: AbortSignal) {
  return request<WhatsAppAnalytics>(`/admin/whatsapp/analytics?days=${days}`, {
    signal,
    noAutomaticRetry: true,
  });
}

export function getWhatsAppConnection(signal: AbortSignal) {
  return request<WhatsAppConnection>("/admin/whatsapp/connection", {
    signal,
    noAutomaticRetry: true,
  });
}

export function checkWhatsAppConnection(signal: AbortSignal) {
  return request<WhatsAppConnection>("/admin/whatsapp/connection/check", {
    method: "POST",
    signal,
    noAutomaticRetry: true,
  });
}

export function getWhatsAppTemplates(signal: AbortSignal) {
  return request<WhatsAppTemplates>("/admin/whatsapp/templates", {
    signal,
    noAutomaticRetry: true,
  });
}

export type InboxConversation = components["schemas"]["InboxConversation"];
export type InboxMessage = components["schemas"]["InboxMessage"];

function inboxQuery(cursor?: string) {
  const query = new URLSearchParams({ paged: "true" });
  if (cursor) query.set("cursor", cursor);
  return query.toString();
}

export function getWhatsAppConversations(
  signal: AbortSignal,
  cursor?: string,
  assignment?: "mine" | "unassigned",
) {
  const query = new URLSearchParams(inboxQuery(cursor));
  if (assignment) query.set("assignment", assignment);

  return request<components["schemas"]["ConversationPage"]>(
    `/admin/whatsapp/conversations?${query}`,
    { signal, noAutomaticRetry: true },
  );
}

export function getWhatsAppMessages(conversationId: string, signal: AbortSignal, cursor?: string) {
  return request<components["schemas"]["MessagePage"]>(
    `/admin/whatsapp/conversations/${encodeURIComponent(conversationId)}/messages?${inboxQuery(cursor)}`,
    { signal, noAutomaticRetry: true },
  );
}

export function changeWhatsAppMode(conversationId: string, humanMode: boolean, version: number) {
  return request<InboxConversation>(
    `/admin/whatsapp/conversations/${encodeURIComponent(conversationId)}/mode`,
    {
      method: "POST",
      body: JSON.stringify({ human_mode: humanMode, expected_version: version }),
      noAutomaticRetry: true,
    },
  );
}

export type WhatsAppStaffReply = components["schemas"]["StaffReply"];

export function queueWhatsAppReply(conversationId: string, body: WhatsAppStaffReply) {
  return request<components["schemas"]["StaffReplyReceipt"]>(
    `/admin/whatsapp/conversations/${encodeURIComponent(conversationId)}/reply`,
    {
      method: "POST",
      body: JSON.stringify(body),
      noAutomaticRetry: true,
    },
  );
}

export type WhatsAppPilotRequest = components["schemas"]["PilotRequest"];

export function queueWhatsAppPilot(body: WhatsAppPilotRequest) {
  return request<components["schemas"]["PilotReceipt"]>("/admin/whatsapp/test-message", {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
}

export type WhatsAppCampaign = components["schemas"]["WhatsAppCampaignOut"];
export type WhatsAppCampaignPreview = components["schemas"]["WhatsAppCampaignPreviewOut"];
export type WhatsAppCampaignCommit = components["schemas"]["CampaignCommit"];

const campaignsPath = "/admin/whatsapp/campaigns";

export function previewWhatsAppCampaign(
  body: components["schemas"]["WhatsAppCampaignPreviewIn"],
  signal: AbortSignal,
) {
  return request<WhatsAppCampaignPreview>(`${campaignsPath}/preview`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}

export function commitWhatsAppCampaign(body: WhatsAppCampaignCommit) {
  return request<WhatsAppCampaign>(campaignsPath, {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
}

export function getWhatsAppCampaigns(offset: number, signal: AbortSignal) {
  const query = new URLSearchParams({ offset: String(offset), limit: "25" });
  return request<WhatsAppCampaign[]>(`${campaignsPath}?${query}`, {
    signal,
    noAutomaticRetry: true,
  });
}

export function getWhatsAppCampaign(id: string, signal: AbortSignal) {
  return request<WhatsAppCampaign>(`${campaignsPath}/${encodeURIComponent(id)}`, {
    signal,
    noAutomaticRetry: true,
  });
}

export function cancelWhatsAppCampaign(id: string) {
  return request<WhatsAppCampaign>(`${campaignsPath}/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    noAutomaticRetry: true,
  });
}

export type WhatsAppStaffAssignment = components["schemas"]["StaffAssignment"];

export function assignWhatsAppConversation(id: string, body: WhatsAppStaffAssignment) {
  return request<InboxConversation>(
    `/admin/whatsapp/conversations/${encodeURIComponent(id)}/assign`,
    {
      method: "POST",
      body: JSON.stringify(body),
      noAutomaticRetry: true,
    },
  );
}
