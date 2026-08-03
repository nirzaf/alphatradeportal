import { request } from "./client";
import type { User } from "@/types";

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
