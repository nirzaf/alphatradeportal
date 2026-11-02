import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PasswordField from "../src/components/common/PasswordField";
import { LanguageProvider } from "../src/i18n";

function renderPasswordField(props: Partial<React.ComponentProps<typeof PasswordField>> = {}) {
  render(
    <LanguageProvider>
      <PasswordField label="Password" defaultValue="SecretPassword12!" {...props} />
    </LanguageProvider>,
  );

  return {
    input: screen.getByLabelText("Password", { selector: "input" }) as HTMLInputElement,
    toggle: screen.getByRole("button", { name: "Show password" }) as HTMLButtonElement,
  };
}

function controlAnimationFrames() {
  let nextId = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    const id = ++nextId;
    callbacks.set(id, callback);
    return id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    callbacks.delete(id);
  });
  return () => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending.forEach((callback) => callback(performance.now()));
  };
}

describe("PasswordField", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("associates an exact label with the hidden input and generated control id", () => {
    const { input, toggle } = renderPasswordField();

    expect(input.type).toBe("password");
    expect(input.id).not.toBe("");
    expect(toggle.getAttribute("aria-controls")).toBe(input.id);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByLabelText("Password Show password", { selector: "input" })).toBeNull();
  });

  it("toggles visibility without changing the value", () => {
    const { input, toggle } = renderPasswordField({ id: "account-password" });

    fireEvent.click(toggle);
    expect(input.type).toBe("text");
    expect(input.value).toBe("SecretPassword12!");
    expect(toggle.getAttribute("aria-controls")).toBe("account-password");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide password" })).toBe(toggle);

    fireEvent.click(toggle);
    expect(input.type).toBe("password");
    expect(input.value).toBe("SecretPassword12!");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("preserves focus and selection for pointer activation", () => {
    const runFrames = controlAnimationFrames();
    const { input, toggle } = renderPasswordField();
    input.focus();
    input.setSelectionRange(2, 8, "forward");

    fireEvent.pointerDown(toggle);
    fireEvent.click(toggle, { detail: 1 });
    runFrames();

    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(8);
    expect(input.selectionDirection).toBe("forward");
  });

  it("does not reclaim focus after a pointer toggle when focus moves before the next frame", () => {
    const runFrames = controlAnimationFrames();
    const { input, toggle } = renderPasswordField();
    input.focus();
    input.setSelectionRange(2, 8, "forward");

    fireEvent.pointerDown(toggle);
    fireEvent.click(toggle, { detail: 1 });
    toggle.focus();
    runFrames();

    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle, { detail: 0 });
    expect(document.activeElement).toBe(toggle);
    expect(input.type).toBe("password");
    expect(input.value).toBe("SecretPassword12!");
  });

  it("keeps focus on a keyboard activation made before the pointer restoration frame", () => {
    const runFrames = controlAnimationFrames();
    const { input, toggle } = renderPasswordField();
    input.focus();
    input.setSelectionRange(2, 8, "forward");

    fireEvent.pointerDown(toggle);
    fireEvent.click(toggle, { detail: 1 });
    toggle.focus();
    fireEvent.click(toggle, { detail: 0 });
    runFrames();

    expect(document.activeElement).toBe(toggle);
    expect(input.type).toBe("password");
    expect(input.value).toBe("SecretPassword12!");
  });

  it("does not reuse a pointer snapshot after focus moves without a pointer click", () => {
    const runFrames = controlAnimationFrames();
    const { input, toggle } = renderPasswordField();
    input.focus();
    input.setSelectionRange(2, 8, "forward");

    fireEvent.pointerDown(toggle);
    toggle.focus();
    fireEvent.click(toggle, { detail: 0 });
    runFrames();

    expect(document.activeElement).toBe(toggle);
    expect(input.type).toBe("text");
  });

  it("keeps keyboard focus on the toggle when activated from the keyboard", () => {
    const { input, toggle } = renderPasswordField();
    toggle.focus();

    fireEvent.click(toggle, { detail: 0 });

    expect(document.activeElement).toBe(toggle);
    expect(input.type).toBe("text");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("disables visibility changes with a disabled input", () => {
    const { input, toggle } = renderPasswordField({ disabled: true });

    expect(input.disabled).toBe(true);
    expect(toggle.disabled).toBe(true);
    fireEvent.click(toggle);
    expect(input.type).toBe("password");
  });
});
