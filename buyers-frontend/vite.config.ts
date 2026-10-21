import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Reserve index-* for the HTML entry; shared helper barrels can also be named index.
        chunkFileNames: (chunk) =>
          `assets/${chunk.name === "index" ? "shared-index" : "[name]"}-[hash].js`,
        manualChunks(id) {
          if (id.includes("packages/shared/src/i18n/translations/en.ts")) return "i18n-en";
          if (id.includes("packages/shared/src/i18n/translations/ta.ts")) return "i18n-ta";
          if (id.includes("packages/shared/src/i18n/translations/si.ts")) return "i18n-si";
          if (id.includes("packages/shared/src/i18n")) return "i18n";
          if (id.includes("packages/shared/src/diagnostics")) return "feedback-tools";
          if (id.includes("lucide-react")) return "icons";
          if (id.includes("better-auth")) return "auth-vendor";
          if (
            id.includes("react-dom") ||
            id.includes("react-router") ||
            id.includes("/react/") ||
            id.includes("scheduler")
          )
            return "react-vendor";
          if (id.includes("node_modules")) return "vendor";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api/auth": {
        target: process.env.AUTH_PROXY_TARGET ?? "http://localhost:3000",
        changeOrigin: true,
      },
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
