import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecoveryGuidance from "../src/components/common/RecoveryGuidance";
import { LanguageProvider } from "../src/i18n";

afterEach(cleanup);

const steps = [
  { key: "sellingUnitRecoveryStepReviewSetup" },
  { key: "sellingUnitRecoveryStepControlledOpening" },
] as const;

function renderGuidance(
  overrides: Partial<React.ComponentProps<typeof RecoveryGuidance>> = {},
  language: "en" | "ta" | "si" = "en",
) {
  return render(
    <LanguageProvider fixedLanguage={language}>
      <RecoveryGuidance
        titleKey="sellingUnitRecoveryNotInitializedTitle"
        descriptionKey="sellingUnitRecoveryNotInitializedDescription"
        severity="warning"
        steps={steps}
        actions={[
          {
            type: "button",
            id: "refresh",
            labelKey: "recoveryRefreshProduct",
            onClick: vi.fn(),
          },
        ]}
        {...overrides}
      />
    </LanguageProvider>,
  );
}

describe("RecoveryGuidance", () => {
  it("keeps the title, explanation and primary action visible while steps are collapsed", () => {
    renderGuidance();

    expect(screen.getByRole("status").textContent).toContain("Inventory setup required");
    expect(screen.getByText(/existing stock has not been verified/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh product" })).toBeTruthy();
    expect(screen.getByText(/authorized inventory operator/i).closest("ol")?.hidden).toBe(true);

    const disclosure = screen.getByRole("button", { name: "What can I do?" });
    const listId = disclosure.getAttribute("aria-controls");
    expect(listId).toBeTruthy();
    fireEvent.click(disclosure);

    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(listId!)?.hidden).toBe(false);
  });

  it("localizes the guidance while preserving its action and step identity", () => {
    renderGuidance({}, "ta");

    expect(screen.getByRole("status").textContent).toContain("கையிருப்பு அமைப்பு தேவை");
    expect(screen.getByRole("button", { name: "பொருளைப் புதுப்பிக்கவும்" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "நான் என்ன செய்யலாம்?" }));
    expect(screen.getByText(/அங்கீகரிக்கப்பட்ட கையிருப்பு இயக்குநரிடம்/)).toBeTruthy();
  });

  it.each(["en", "ta", "si"] as const)("renders localized guidance in %s", (language) => {
    renderGuidance({}, language);
    expect(
      screen.getByRole("button", { name: /What can I do\?|நான் என்ன செய்யலாம்\?|මට කළ හැක්කේ/ }),
    ).toBeTruthy();
  });

  it("uses real links and gives separate guidance instances unique disclosure controls", () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <RecoveryGuidance
          titleKey="sellingUnitRecoveryNotInitializedTitle"
          descriptionKey="sellingUnitRecoveryNotInitializedDescription"
          severity="warning"
          steps={steps}
          actions={[
            {
              type: "link",
              id: "inventory",
              labelKey: "recoveryViewInventory",
              href: "/?section=inventory",
              target: "_blank",
            },
          ]}
        />
        <RecoveryGuidance
          titleKey="sellingUnitRecoveryNotInitializedTitle"
          descriptionKey="sellingUnitRecoveryNotInitializedDescription"
          severity="warning"
          steps={steps}
          actions={[
            {
              type: "link",
              id: "inventory",
              labelKey: "recoveryViewInventory",
              href: "/?section=inventory",
            },
          ]}
        />
      </LanguageProvider>,
    );

    const links = screen.getAllByRole("link", { name: "View inventory" });
    expect(links[0]?.getAttribute("href")).toBe("/?section=inventory");
    expect(links[0]?.getAttribute("rel")).toContain("noopener");
    expect(links[1]?.getAttribute("target")).toBeNull();
    const ids = screen
      .getAllByRole("button", { name: "What can I do?" })
      .map((button) => button.getAttribute("aria-controls"));
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("prevents a pending action from being triggered again and never submits its parent form", async () => {
    let finish: (() => void) | undefined;
    const onClick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <LanguageProvider fixedLanguage="en">
        <form onSubmit={onSubmit}>
          <RecoveryGuidance
            titleKey="sellingUnitRecoveryNotInitializedTitle"
            descriptionKey="sellingUnitRecoveryNotInitializedDescription"
            severity="error"
            steps={steps}
            actions={[
              {
                type: "button",
                id: "refresh",
                labelKey: "recoveryRefreshProduct",
                pendingLabelKey: "recoveryRefreshing",
                onClick,
              },
            ]}
          />
        </form>
      </LanguageProvider>,
    );

    const action = screen.getByRole("button", { name: "Refresh product" });
    fireEvent.click(action);
    fireEvent.click(action);
    expect(onClick).toHaveBeenCalledOnce();
    expect(action.getAttribute("type")).toBe("button");
    expect(onSubmit).not.toHaveBeenCalled();
    await waitFor(() => expect(action).toHaveProperty("disabled", true));
    finish?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh product" })).toBeTruthy(),
    );
  });

  it("does not invoke a caller-disabled action", () => {
    const onClick = vi.fn();
    renderGuidance({
      actions: [
        {
          type: "button",
          id: "refresh",
          labelKey: "recoveryRefreshProduct",
          onClick,
          disabled: true,
        },
      ],
    });

    const action = screen.getByRole("button", { name: "Refresh product" });
    expect(action).toHaveProperty("disabled", true);
    fireEvent.click(action);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("omits unsafe request references and renders a safe current reference", () => {
    const { rerender } = renderGuidance({ requestId: "request.ref-1234" });
    expect(screen.getByText("request.ref-1234")).toBeTruthy();

    rerender(
      <LanguageProvider fixedLanguage="en">
        <RecoveryGuidance
          titleKey="sellingUnitRecoveryNotInitializedTitle"
          descriptionKey="sellingUnitRecoveryNotInitializedDescription"
          severity="error"
          steps={steps}
          requestId="token=should-not-render"
        />
      </LanguageProvider>,
    );
    expect(screen.queryByText(/token=should-not-render/)).toBeNull();
  });

  it("does not render empty or inert actions", () => {
    renderGuidance({ actions: [] });
    expect(screen.queryByRole("button", { name: "Refresh product" })).toBeNull();
    expect(screen.getByRole("button", { name: "What can I do?" })).toBeTruthy();
  });
});
