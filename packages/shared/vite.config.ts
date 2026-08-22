import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    coverage: {
      include: [
        "src/index.ts",
        "src/api/client.ts",
        "src/api/catalog.ts",
        "src/api/analytics.ts",
        "src/api/feedback.ts",
        "src/api/generated.ts",
        "src/api/index.ts",
        "src/auth/auth-client.ts",
        "src/auth/base-url.ts",
        "src/i18n.tsx",
        "src/hooks/useBusinessContent.ts",
        "src/components/common/AsyncButton.tsx",
        "src/components/common/AsyncState.tsx",
        "src/components/common/BrandLogo.tsx",
        "src/components/common/Dialog.tsx",
        "src/components/common/FeedbackDialog.tsx",
        "src/components/common/IconButton.tsx",
        "src/components/common/NotificationMenu.tsx",
        "src/components/common/PasswordField.tsx",
        "src/components/common/ProfileModal.tsx",
        "src/components/common/ErrorBoundary.tsx",
        "src/components/ui/Button.tsx",
        "src/components/ui/FilterChip.tsx",
        "src/components/ui/QuantityStepper.tsx",
        "src/components/ui/Select.tsx",
        "src/components/ui/TextInput.tsx",
      ],
      reporter: ["text", "cobertura"],
      thresholds: { lines: 50, branches: 45 },
    },
  },
});
