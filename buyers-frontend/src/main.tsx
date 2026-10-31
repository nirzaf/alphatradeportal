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
import PublicOfflineGuide from "./pwa/PublicOfflineGuideView";
import "./index.css";

void initializeSupportSession("buyer").then(() => {
  installClientDiagnostics({
    portal: "buyer",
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
                  release={import.meta.env.VITE_RELEASE_SHA}
                  publicOfflineContent={<PublicOfflineGuide />}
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
