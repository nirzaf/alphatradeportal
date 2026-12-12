import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider, type Language } from "@alphatrade/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicOfferCaption from "@/components/dashboard/PublicOfferCaption";

afterEach(cleanup);

function setup(caption = "Fresh tea", language: Language = "en") {
  const onChange = vi.fn();
  const view = (target: Language, current: string) => (
    <LanguageProvider fixedLanguage="en">
      <PublicOfferCaption language={target} caption={current} onChange={onChange} />
    </LanguageProvider>
  );
  const { rerender } = render(view(language, caption));
  const trigger = screen.getByRole("button", { name: "Add price or offer" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = within(screen.getByRole("dialog", { name: "Add price or offer" }));
  const input = (label: string, value: string) =>
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  return {
    onChange,
    trigger,
    dialog,
    amount: (value: string) => input("Public price (LKR)", value),
    unit: (value: string) => input("Selling unit", value),
    offer: (value: string) => input("Offer details", value),
    add: dialog.getByRole("button", { name: "Add to caption" }) as HTMLButtonElement,
    changeTarget: (next: Language, current: string) => rerender(view(next, current)),
  };
}

describe("public Facebook offer copy", () => {
  it("previews an authored price and offer and adds them only on request", () => {
    const { amount, unit, offer, dialog, add, onChange, trigger } = setup();
    expect(add.disabled).toBe(true);
    expect(dialog.getByText(/confidential wholesale prices/)).toBeTruthy();
    amount("250.00");
    expect(add.disabled).toBe(true);
    expect(dialog.getByText("Enter the selling unit for this price.")).toBeTruthy();
    unit("pack of 6");
    offer("Offer valid until 18 December.");
    expect(dialog.getByText(/Rs\. 250\.00 \/ pack of 6/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(add);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      "Fresh tea\n\nRs. 250.00 / pack of 6\nOffer valid until 18 December.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    ["ta", "6 கொண்ட பொதி", "ரூ. 100 / 6 கொண்ட பொதி"],
    ["si", "6ක ඇසුරුමක්", "රු. 100 / 6ක ඇසුරුමක්"],
  ] as const)(
    "uses the selected %s post language independently of the interface",
    (language, basis, line) => {
      const { amount, unit, add, onChange } = setup("", language);
      amount("100");
      unit(basis);
      fireEvent.click(add);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(line);
    },
  );

  it("allows an offer without a price up to exactly 500 code points", () => {
    const original = "🍵".repeat(495);
    const { offer, add, onChange } = setup(original);
    offer("T\0a");
    expect(add.disabled).toBe(true);
    offer("Tea!");
    expect(add.disabled).toBe(true);
    offer("Tea");
    fireEvent.click(add);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(`${original}\n\nTea`);
  });

  it("blocks malformed prices, units without a price and duplicate additions", () => {
    const { amount, unit, offer, add, onChange } = setup("Tea\n\nRs. 250 / pack\nToday only");
    unit("pack");
    for (const invalid of ["", "0.00", "-1", "2.567", "1e3", "1234567890123", "250"]) {
      amount(invalid);
      expect(add.disabled).toBe(true);
    }
    amount("500");
    offer("Today only");
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("discards modal input on Escape, Cancel and a target change", () => {
    const { offer, trigger, changeTarget, onChange } = setup();
    offer("Do not append");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(trigger);
    expect((screen.getByLabelText("Offer details") as HTMLTextAreaElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    changeTarget("si", "Fresh tea");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
