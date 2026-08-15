import { request } from "./client";
import type { User } from "../types";
import type { Language } from "../i18n";

export function getMe() {
  return request<User>("/users/me");
}

export function getOnboardingStatus() {
  return request<{ status: string; profile_required: boolean }>("/onboarding/status");
}

export function createOnboardingProfile(body: {
  business_name: string;
  contact_name: string;
  district?: string;
  business_type?: string;
  language_preference?: Language;
}) {
  return request<{ status: string; profile_required: boolean }>("/onboarding/profile", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type ProfileFields = Partial<{
  business_name: string;
  contact_name: string;
  district: string;
  business_type: string;
  language_preference: Language;
}>;

export function updateProfile(fields: ProfileFields) {
  return request<User>("/users/me/profile", {
    method: "PATCH",
    body: JSON.stringify(fields),
  });
}

export function updatePortalEmail(email: string) {
  return request<User>("/users/me/email", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
}
