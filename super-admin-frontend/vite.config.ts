import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: {
    port: 5175,
    proxy: {
      "/api/auth": { target: process.env.AUTH_PROXY_TARGET ?? "http://localhost:3000", changeOrigin: true },
      "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:8000", changeOrigin: true },
    },
  },
  test: {
    coverage: {
      allowExternal: true,
      include: [
        "src/**/*.{ts,tsx}",
        path.resolve(__dirname, "../packages/shared/src/api/client.ts"),
        path.resolve(__dirname, "../packages/shared/src/i18n.tsx"),
      ],
    },
  },
});
