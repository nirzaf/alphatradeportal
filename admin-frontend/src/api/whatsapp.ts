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

export function getWhatsAppConversations(signal: AbortSignal) {
  return request<InboxConversation[]>("/admin/whatsapp/conversations", {
    signal,
    noAutomaticRetry: true,
  });
}

export function getWhatsAppMessages(conversationId: string, signal: AbortSignal) {
  return request<InboxMessage[]>(
    `/admin/whatsapp/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      signal,
      noAutomaticRetry: true,
    },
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
