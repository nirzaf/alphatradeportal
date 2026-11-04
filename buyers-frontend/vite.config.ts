import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  define: { "import.meta.env.PWA_REMOVING": process.env.PWA_SELF_DESTROY === "true" },
  plugins: [
    tailwindcss(),
    react(),
    VitePWA({
      strategies: "generateSW",
      registerType: "prompt",
      injectRegister: false,
      // Same-path emergency decommission, exercised by the isolated PWA suite.
      selfDestroying: process.env.PWA_SELF_DESTROY === "true",
      includeAssets: [
        "pwa-192x192.png",
        "pwa-512x512.png",
        "pwa-maskable-512x512.png",
        "apple-touch-icon.png",
        "atc-logo-transparent.png",
      ],
      manifest: {
        id: "/",
        name: "Alpha Trade Centre",
        short_name: "Alpha Trade",
        description: "Alpha Trade Centre buyer portal",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#ed1c24",
        icons: [
          { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html}"],
        globIgnores: ["privacy-policy/**", "terms/**", "data-deletion/**"],
        cleanupOutdatedCaches: true,
        inlineWorkboxRuntime: true,
        clientsClaim: false,
        skipWaiting: false,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [
          /^\/api(?:\/|\?|$)/,
          /^\/invoices(?:\/|\?|$)/,
          /^\/health(?:\/|\?|$)/,
          /^\/\.well-known(?:\/|\?|$)/,
          /^\/(?:privacy-policy|terms|data-deletion)(?:\/|$)/,
        ],
        runtimeCaching: [],
      },
    }),
  ],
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
