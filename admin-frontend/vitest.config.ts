import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    setupFiles: ["./src/test/setup.ts"],
    // React 19's production CJS build omits `act`, which @testing-library/react
    // requires. Force development mode so the suite is immune to the ambient
    // NODE_ENV of the shell running it.
    env: {
      NODE_ENV: "development",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "cobertura", "json-summary"],
      reportsDirectory: "coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/main.tsx", "src/**/*.d.ts", "src/test/**"],
      thresholds: { lines: 50, branches: 50 },
    },
  },
});
