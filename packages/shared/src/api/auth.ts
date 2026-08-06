import { request } from "./client";
import type { User } from "../types";

export function getMe() {
  return request<User>("/users/me");
}

export function getOnboardingStatus() {
  return request<{ status: string; profile_required: boolean }>("/onboarding/status");
}

export function createOnboardingProfile(body: {
  business_name: string;
  contact_name: string;
  phone?: string;
  district?: string;
  business_type?: string;
}) {
  return request<{ status: string; profile_required: boolean }>("/onboarding/profile", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type ProfileFields = Partial<
  Record<"business_name" | "contact_name" | "phone" | "district" | "business_type", string>
>;

export function updateProfile(fields: ProfileFields) {
  return request<User>("/users/me/profile", {
    method: "PATCH",
    body: JSON.stringify(fields),
  });
}
