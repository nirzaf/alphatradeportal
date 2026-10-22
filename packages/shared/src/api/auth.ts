import { request } from "./client";
import type { components } from "./generated";
import type { User } from "../types";

type UserWire = components["schemas"]["UserOut"];
type OnboardingStatus = components["schemas"]["OnboardingStatus"];
type OnboardingProfile = components["schemas"]["OnboardingProfile"];

function mapRole(role: string): User["role"] {
  switch (role) {
    case "buyer":
    case "admin":
    case "catalog_staff":
    case "super_admin":
      return role;
    default:
      throw new TypeError(`Unsupported portal role: ${role}`);
  }
}

function mapUser(user: UserWire): User {
  return {
    id: user.id,
    email: user.email ?? null,
    name: user.name,
    business_name: user.business_name,
    contact_name: user.contact_name,
    phone: user.phone ?? null,
    phone_verified: user.phone_verified ?? false,
    email_verified: user.email_verified ?? false,
    province: user.province ?? null,
    district: user.district ?? null,
    city: user.city ?? null,
    street_address: user.street_address ?? null,
    business_type: user.business_type ?? null,
    role: mapRole(user.role),
    status: user.status,
    password_change_required: user.password_change_required,
    status_reason: user.status_reason ?? null,
    status_changed_at: user.status_changed_at ?? null,
    language_preference: user.language_preference ?? "en",
  };
}

export function getMe(allowPrincipalTransition = false) {
  return request<UserWire>("/users/me", {
    allowAuthPrincipalTransition: allowPrincipalTransition,
  }).then(mapUser);
}

export function getOnboardingStatus() {
  return request<OnboardingStatus>("/onboarding/status");
}

export function createOnboardingProfile(body: OnboardingProfile) {
  return request<OnboardingStatus>("/onboarding/profile", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type ProfileFields = components["schemas"]["ProfileUpdate"];

export function updateProfile(fields: ProfileFields) {
  return request<UserWire>("/users/me/profile", {
    method: "PATCH",
    body: JSON.stringify(fields),
  }).then(mapUser);
}
