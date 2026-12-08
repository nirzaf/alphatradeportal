import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import McpAccessPanel from "@/components/McpAccessPanel";

const api = vi.hoisted(() => ({
  listMcpAccessTokens: vi.fn(),
  createMcpAccessToken: vi.fn(),
  revokeMcpAccessToken: vi.fn(),
}));
vi.mock("@/api/mcpAccess", () => api);

const issued = {
  id: "90e80f4e-b761-4684-80e8-01b0efc4cd42",
  label: "Codex on my Mac",
  token: `at_mcp_${"x".repeat(43)}`,
  mcpUrl: "https://api.example.test/api/auth/mcp",
  createdAt: "2026-12-07T00:00:00.000Z",
  expiresAt: "2026-12-14T00:00:00.000Z",
  shownOnce: true as const,
};

function mount(onStepUpRequired = vi.fn()) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <McpAccessPanel onStepUpRequired={onStepUpRequired} />
    </LanguageProvider>,
  );
}

describe("Super Admin MCP access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listMcpAccessTokens.mockResolvedValue({
      items: [],
      mcpUrl: issued.mcpUrl,
      rateLimitPerMinute: 60,
      maxTokenLifetimeSeconds: 604800,
    });
    api.createMcpAccessToken.mockResolvedValue(issued);
    api.revokeMcpAccessToken.mockResolvedValue({ ok: true, id: issued.id });
  });
  afterEach(() => cleanup());

  it("shows a newly created secret once and lists metadata without storing the secret", async () => {
    const metadata = {
      id: issued.id,
      label: issued.label,
      createdAt: issued.createdAt,
      expiresAt: issued.expiresAt,
      status: "active" as const,
    };
    api.listMcpAccessTokens
      .mockResolvedValueOnce({
        items: [],
        mcpUrl: issued.mcpUrl,
        rateLimitPerMinute: 60,
        maxTokenLifetimeSeconds: 604800,
      })
      .mockResolvedValue({
        items: [metadata],
        mcpUrl: issued.mcpUrl,
        rateLimitPerMinute: 60,
        maxTokenLifetimeSeconds: 604800,
      });
    mount();
    await screen.findByText("No MCP credentials have been issued for this account.");
    fireEvent.click(screen.getAllByRole("button", { name: "Create credential" })[0]!);
    fireEvent.change(screen.getByLabelText("Credential label"), {
      target: { value: issued.label },
    });
    fireEvent.change(screen.getByLabelText(/Type CREATE MCP ACCESS TOKEN/), {
      target: { value: "CREATE MCP ACCESS TOKEN" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Create credential" })[1]!);

    const secret = await screen.findByLabelText("MCP bearer credential");
    expect((secret as HTMLInputElement).value).toBe(issued.token);
    expect(api.createMcpAccessToken).toHaveBeenCalledWith(issued.label);
    expect(await screen.findByText(issued.label)).toBeTruthy();
    expect(screen.queryByText(issued.token)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Saved; hide secret" }));
    await waitFor(() => expect(screen.queryByLabelText("MCP bearer credential")).toBeNull());
    expect(screen.getByText(issued.label)).toBeTruthy();
    expect(screen.queryByText(issued.token)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("requires typed revocation confirmation and reports the token removed", async () => {
    api.listMcpAccessTokens.mockResolvedValue({
      items: [
        {
          id: issued.id,
          label: issued.label,
          createdAt: issued.createdAt,
          expiresAt: issued.expiresAt,
          status: "active",
        },
      ],
      mcpUrl: issued.mcpUrl,
      rateLimitPerMinute: 60,
      maxTokenLifetimeSeconds: 604800,
    });
    mount();
    await screen.findByText(issued.label);
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const revoke = screen.getByRole("button", { name: /Revoke credential/ });
    expect((revoke as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type REVOKE MCP ACCESS TOKEN/), {
      target: { value: "REVOKE MCP ACCESS TOKEN" },
    });
    fireEvent.click(revoke);
    await waitFor(() => expect(api.revokeMcpAccessToken).toHaveBeenCalledWith(issued.id));
    expect(await screen.findByText(/was revoked/)).toBeTruthy();
  });

  it("returns to Super Admin email verification when the server requires step-up", async () => {
    const stepUp = vi.fn();
    api.listMcpAccessTokens.mockRejectedValueOnce(
      new RequestError("step up required", 403, "SUPER_ADMIN_STEP_UP_REQUIRED"),
    );
    mount(stepUp);
    await waitFor(() => expect(stepUp).toHaveBeenCalledOnce());
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Fresh Super Admin email verification/,
    );
  });

  it("blocks another issue until an uncertain create outcome is reconciled by refresh", async () => {
    api.createMcpAccessToken.mockRejectedValueOnce(
      new RequestError("unavailable", 503, "MCP_ACCESS_NETWORK_ERROR"),
    );
    mount();
    await screen.findByText("No MCP credentials have been issued for this account.");
    fireEvent.click(screen.getAllByRole("button", { name: "Create credential" })[0]!);
    fireEvent.change(screen.getByLabelText("Credential label"), {
      target: { value: issued.label },
    });
    fireEvent.change(screen.getByLabelText(/Type CREATE MCP ACCESS TOKEN/), {
      target: { value: "CREATE MCP ACCESS TOKEN" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Create credential" })[1]!);
    expect(await screen.findByText(/may have been created/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create credential" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    api.listMcpAccessTokens.mockResolvedValueOnce({
      items: [],
      mcpUrl: issued.mcpUrl,
      rateLimitPerMinute: 60,
      maxTokenLifetimeSeconds: 604800,
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Create credential" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });
});
