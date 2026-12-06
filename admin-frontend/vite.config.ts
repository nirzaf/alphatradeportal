import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { VitePWA } from "vite-plugin-pwa";
import {
  portalReleaseConfig,
  portalReleasePlugin,
} from "../packages/shared/src/pwa/vite-release.ts";

const portalRelease = portalReleaseConfig("admin");

export default defineConfig({
  define: {
    "import.meta.env.PWA_REMOVING": process.env.PWA_SELF_DESTROY === "true",
    __ATC_PWA_REMOVING__: process.env.PWA_SELF_DESTROY === "true",
    __ATC_PORTAL__: JSON.stringify(portalRelease.portal),
    __ATC_BUILD_ID__: JSON.stringify(portalRelease.buildId),
    __ATC_RELEASE_SHA__: JSON.stringify(portalRelease.releaseSha),
    __ATC_DEPLOYMENT_GENERATION__: JSON.stringify(portalRelease.deploymentGeneration),
    "import.meta.env.VITE_BUILD_ID": JSON.stringify(portalRelease.buildId),
    "import.meta.env.VITE_DEPLOYMENT_GENERATION": JSON.stringify(
      portalRelease.deploymentGeneration,
    ),
  },
  plugins: [
    tailwindcss(),
    react(),
    portalReleasePlugin(portalRelease),
    VitePWA({
      strategies: "injectManifest",
      registerType: "prompt",
      injectRegister: false,
      srcDir: "../packages/shared/src/pwa",
      filename: "sw.ts",
      includeAssets: [
        "pwa-192x192.png",
        "pwa-512x512.png",
        "pwa-maskable-512x512.png",
        "apple-touch-icon.png",
        "atc-logo-transparent.png",
      ],
      manifest: {
        id: "/",
        name: "Alpha Trade Centre — Admin",
        short_name: "ATC Admin",
        description: "Alpha Trade Centre admin portal",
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
      injectManifest: {
        globPatterns: process.env.PWA_SELF_DESTROY === "true" ? [] : ["**/*.{js,css,html}"],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              debugName: "portal dependency chunks",
              test: (id) => id.includes("packages/shared/src/") || id.includes("node_modules"),
              name: (id) => {
                if (
                  id.includes("packages/shared/src/pwa/") ||
                  id.includes("packages/shared/src/i18n.tsx") ||
                  id.includes("packages/shared/src/i18n/notification-translations.ts")
                )
                  return "shared-runtime";
                if (id.includes("packages/shared/src/i18n/translations/en")) return "i18n-en";
                if (id.includes("packages/shared/src/i18n/translations/ta")) return "i18n-ta";
                if (id.includes("packages/shared/src/i18n/translations/si")) return "i18n-si";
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
                return null;
              },
            },
          ],
        },
        strictExecutionOrder: true,
      },
    },
  },
  server: {
    port: 5174,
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
  test: {
    coverage: {
      allowExternal: true,
      include: [
        "src/**/*.{ts,tsx}",
        path.resolve(import.meta.dirname, "../packages/shared/src/api/client.ts"),
        path.resolve(import.meta.dirname, "../packages/shared/src/i18n.tsx"),
        "src/hooks/useAdminData.ts",
      ],
    },
  },
});
