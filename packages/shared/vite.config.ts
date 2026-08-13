import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    coverage: {
      include: ["src/api/client.ts", "src/i18n.tsx", "src/components/common/PasswordField.tsx"],
      reporter: ["text", "cobertura"],
    },
  },
});
