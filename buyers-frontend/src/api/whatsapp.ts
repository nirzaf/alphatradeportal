import { request } from "@alphatrade/shared/api";

type LinkStatus = {
  linked: boolean;
  expires_at?: string | null;
  masked_number?: string | null;
};

export type WhatsAppPreferences = {
  order_updates: boolean;
  marketing: boolean;
  version: number;
};

export function readWhatsAppLink(signal: AbortSignal) {
  return request<LinkStatus>("/buyer/whatsapp/link", { signal, noAutomaticRetry: true });
}

export function unlinkWhatsApp() {
  return request<LinkStatus>("/buyer/whatsapp/link", { method: "DELETE", noAutomaticRetry: true });
}

export function readWhatsAppPreferences(signal: AbortSignal) {
  return request<WhatsAppPreferences>("/buyer/whatsapp/preferences", {
    signal,
    noAutomaticRetry: true,
  });
}

export function saveWhatsAppPreferences(preferences: WhatsAppPreferences) {
  const { version, ...choices } = preferences;
  return request<WhatsAppPreferences>("/buyer/whatsapp/preferences", {
    method: "PATCH",
    body: JSON.stringify({ ...choices, expected_version: version }),
    noAutomaticRetry: true,
  });
}

export function inspectWhatsAppLink(challenge: string, signal: AbortSignal) {
  return request<LinkStatus>("/buyer/whatsapp/link/inspect", {
    method: "POST",
    body: JSON.stringify({ challenge }),
    signal,
    noAutomaticRetry: true,
  });
}

export function confirmWhatsAppLink(challenge: string) {
  return request<LinkStatus>("/buyer/whatsapp/link/confirm", {
    method: "POST",
    body: JSON.stringify({ challenge }),
    noAutomaticRetry: true,
  });
}
