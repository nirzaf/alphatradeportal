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
        "src/api/generated.ts",
        "src/api/index.ts",
        "src/auth/auth-client.ts",
        "src/auth/base-url.ts",
        "src/i18n.tsx",
        "src/components/common/PasswordField.tsx",
        "src/components/common/ErrorBoundary.tsx",
      ],
      reporter: ["text", "cobertura"],
      thresholds: { lines: 50, branches: 45 },
    },
  },
});
