import { LogoutNotice } from "@alphatrade/shared";
import { PwaBoundary } from "@alphatrade/shared/pwa";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider, initializeSupportSession } from "@alphatrade/shared/auth";
import {
  ErrorBoundary,
  installClientDiagnostics,
  LanguageProvider,
  QueryProvider,
  SupportSessionBoundary,
} from "@alphatrade/shared";
import App from "./App";
import "./index.css";

void initializeSupportSession("admin").then(() => {
  installClientDiagnostics({
    portal: "admin",
    releaseSha: import.meta.env.VITE_RELEASE_SHA,
    appVersion: import.meta.env.VITE_APP_VERSION,
  });

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LanguageProvider>
        <QueryProvider>
          <ErrorBoundary>
            <AuthProvider>
              <SupportSessionBoundary>
                <PwaBoundary
                  enabled={import.meta.env.PROD && !import.meta.env.PWA_REMOVING}
                  portal="admin"
                  release={import.meta.env.VITE_RELEASE_SHA}
                  buildId={import.meta.env.VITE_BUILD_ID}
                  deploymentGeneration={import.meta.env.VITE_DEPLOYMENT_GENERATION}
                >
                  <LogoutNotice />
                  <App />
                </PwaBoundary>
              </SupportSessionBoundary>
            </AuthProvider>
          </ErrorBoundary>
        </QueryProvider>
      </LanguageProvider>
    </StrictMode>,
  );
});
