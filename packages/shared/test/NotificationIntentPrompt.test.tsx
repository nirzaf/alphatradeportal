import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import NotificationIntentPrompt from "../src/components/common/NotificationIntentPrompt";
import { LanguageProvider } from "../src/i18n";
import {
  clearPendingNotificationIntent,
  persistActiveNotificationIntent,
  setActiveNotificationIntent,
} from "../src/auth/notification-intent";
import type { User } from "../src/types";

const user = { id: 8, role: "buyer" } as User;
function renderPrompt(onContinue = vi.fn()) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <NotificationIntentPrompt user={user} surface="buyer" onContinue={onContinue} />
    </LanguageProvider>,
  );
}

describe("NotificationIntentPrompt", () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    clearPendingNotificationIntent();
  });

  it("offers explicit same-identity continuation and clears it after selection", () => {
    setActiveNotificationIntent({ kind: "claim", claimId: 4 }, "buyer", user);
    persistActiveNotificationIntent("/claims/4");
    const onContinue = vi.fn();
    renderPrompt(onContinue);
    fireEvent.click(screen.getByRole("button", { name: "Continue to notification" }));
    expect(onContinue).toHaveBeenCalledWith({ kind: "claim", claimId: 4 });
    expect(sessionStorage.getItem("alpha.notification.pending-intent.v1")).toBeNull();
  });

  it("does not offer a target action to a different identity", () => {
    setActiveNotificationIntent({ kind: "claim", claimId: 4 }, "buyer", user);
    persistActiveNotificationIntent("/claims/4");
    render(
      <LanguageProvider fixedLanguage="en">
        <NotificationIntentPrompt user={{ ...user, id: 9 }} surface="buyer" onContinue={vi.fn()} />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("button", { name: "Continue to notification" })).toBeNull();
    expect(
      screen.getByText("A saved notification belongs to a different sign-in context."),
    ).toBeTruthy();
  });
});
