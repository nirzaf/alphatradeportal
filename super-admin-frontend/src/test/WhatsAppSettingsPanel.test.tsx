import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RequestError } from "@alphatrade/shared/api";
import WhatsAppSettingsPanel from "@/components/WhatsAppSettingsPanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({
  whatsappSettings: vi.fn(),
  changeWhatsAppSettings: vi.fn(),
  testWhatsAppConnection: vi.fn(),
}));
const initial: api.WhatsAppSettings = {
  mode: "disabled",
  version: 1,
  deployment_enabled: true,
  release_matches: true,
  encryption_ready: true,
  phone_suffix: "0101",
  pilot_size: 1,
  signed_message_at: null,
  pilot_delivered: false,
  order_confirmed: false,
  notification_delivered: false,
  review_id: null,
  owner_approved_until: null,
  mappings: "",
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function open() {
  const step = vi.fn();
  render(<WhatsAppSettingsPanel onStepUpRequired={step} />);
  expect(api.whatsappSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("View channel status"));
  return step;
}
it("requires a current provider check, typed action and exact version before a pilot", async () => {
  vi.mocked(api.whatsappSettings).mockResolvedValue(initial);
  vi.mocked(api.testWhatsAppConnection).mockResolvedValue({
    ...initial,
    number_verified: true,
    checked_at: "2026-12-12T00:00:00Z",
  });
  vi.mocked(api.changeWhatsAppSettings).mockResolvedValue({
    ...initial,
    mode: "pilot",
    version: 2,
  });
  open();
  const check = await screen.findByText("Test connection");
  expect(screen.queryByText("Start restricted pilot")).toBeNull();
  fireEvent.click(check);
  fireEvent.click(await screen.findByText("Start restricted pilot"));
  const start = screen.getByRole("button", { name: "Start restricted pilot" });
  expect(start.hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("Type PILOT to confirm"), { target: { value: "PILOT" } });
  fireEvent.click(start);
  fireEvent.click(start);
  await screen.findByText("Pilot evidence");
  expect(api.changeWhatsAppSettings).toHaveBeenCalledExactlyOnceWith({
    action: "pilot",
    expected_version: 1,
    confirmation: "PILOT",
  });
  expect(screen.queryByText("Activate live ordering")).toBeNull();
});
it("drops privileged data when elevation lapses and never replays the request", async () => {
  vi.mocked(api.whatsappSettings).mockResolvedValue(initial);
  vi.mocked(api.testWhatsAppConnection).mockRejectedValue(
    new RequestError("raw private failure", 403, "SUPER_ADMIN_STEP_UP_REQUIRED", null, "ref-1"),
  );
  const step = open();
  fireEvent.click(await screen.findByText("Test connection"));
  expect((await screen.findByRole("alert")).textContent).toContain("ref-1");
  expect(step).toHaveBeenCalledOnce();
  expect(screen.queryByText(/0101|raw private failure/)).toBeNull();
  expect(api.changeWhatsAppSettings).not.toHaveBeenCalled();
});
it("discards credential inputs on cancel and reconciles an ambiguous disable without replay", async () => {
  vi.mocked(api.whatsappSettings)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...initial, mode: "pilot" });
  vi.mocked(api.changeWhatsAppSettings).mockRejectedValue(new TypeError("private response"));
  open();
  fireEvent.click(await screen.findByText("Configure connection and templates"));
  const token = screen.getByLabelText("System user access token") as HTMLInputElement;
  expect(token.type).toBe("password");
  fireEvent.change(token, { target: { value: "fixture-private" } });
  fireEvent.click(screen.getByText("Cancel"));
  expect(screen.queryByDisplayValue("fixture-private")).toBeNull();
  fireEvent.click(screen.getByText("Refresh status"));
  fireEvent.click(await screen.findByText("Disable ordering"));
  fireEvent.change(screen.getByLabelText("Type DISABLE to confirm"), {
    target: { value: "DISABLE" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Disable ordering" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Change unconfirmed");
  expect(api.changeWhatsAppSettings).toHaveBeenCalledOnce();
  expect(screen.queryByText(/private response|Disable ordering/)).toBeNull();
});
