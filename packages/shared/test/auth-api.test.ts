import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import {
  createOnboardingProfile,
  getMe,
  getOnboardingStatus,
  updateProfile,
} from "../src/api/auth";

describe("profile API transport", () => {
  beforeEach(() => request.mockReset());

  it("maps generated user defaults into the authenticated user model", async () => {
    request.mockResolvedValue({
      id: 7,
      name: "Trade Buyer",
      business_name: "Trade Stores",
      contact_name: "Buyer",
      role: "buyer",
      status: "active",
    });

    await expect(getMe()).resolves.toMatchObject({
      id: 7,
      email: null,
      phone: null,
      phone_verified: false,
      email_verified: false,
      role: "buyer",
      language_preference: "en",
    });
  });

  it("allows the auth boundary to re-read identity during a fenced principal transition", async () => {
    request.mockResolvedValue({
      id: 8,
      name: "Second Buyer",
      business_name: "Second Stores",
      contact_name: "Buyer",
      role: "buyer",
      status: "active",
    });

    await getMe(true);

    expect(request).toHaveBeenCalledWith("/users/me", {
      allowAuthPrincipalTransition: true,
    });
  });

  it("uses generated onboarding and profile request contracts", async () => {
    request
      .mockResolvedValueOnce({ status: "pending_approval", profile_required: false })
      .mockResolvedValueOnce({ status: "pending_approval", profile_required: false })
      .mockResolvedValueOnce({
        id: 7,
        name: "Trade Buyer",
        business_name: "Updated Stores",
        contact_name: "Buyer",
        role: "buyer",
        status: "active",
      });

    await getOnboardingStatus();
    await createOnboardingProfile({
      business_name: "Trade Stores",
      contact_name: "Buyer",
      district: "Colombo",
      city: "Colombo",
    });
    await updateProfile({ business_name: "Updated Stores" });

    expect(request).toHaveBeenNthCalledWith(1, "/onboarding/status");
    expect(request).toHaveBeenNthCalledWith(2, "/onboarding/profile", {
      method: "POST",
      body: JSON.stringify({
        business_name: "Trade Stores",
        contact_name: "Buyer",
        district: "Colombo",
        city: "Colombo",
      }),
    });
    expect(request).toHaveBeenNthCalledWith(3, "/users/me/profile", {
      method: "PATCH",
      body: JSON.stringify({ business_name: "Updated Stores" }),
    });
  });
});
