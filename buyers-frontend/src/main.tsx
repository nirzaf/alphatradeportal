import { LogoutNotice } from "@alphatrade/shared";
import { PwaBoundary } from "@alphatrade/shared/pwa";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider, initializeSupportSession } from "@alphatrade/shared/auth";
import {
  ErrorBoundary,
  installClientDiagnostics,
  LanguageProvider,
  QueryProvider,
  SupportSessionBoundary,
} from "@alphatrade/shared";
import { AppContent } from "./App";
import { captureInitialPromotionFragment } from "./analytics/promotionLink";
import PromotionFragmentSync from "./analytics/PromotionFragmentSync";
import PublicOfflineGuide from "./pwa/PublicOfflineGuideView";
import "./index.css";

captureInitialPromotionFragment();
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
              <BrowserRouter>
                <PromotionFragmentSync />
                <SupportSessionBoundary>
                  <PwaBoundary
                    enabled={import.meta.env.PROD && !import.meta.env.PWA_REMOVING}
                    portal="buyer"
                    release={import.meta.env.VITE_RELEASE_SHA}
                    buildId={import.meta.env.VITE_BUILD_ID}
                    deploymentGeneration={import.meta.env.VITE_DEPLOYMENT_GENERATION}
                    publicOfflineContent={<PublicOfflineGuide />}
                  >
                    <LogoutNotice />
                    <AppContent />
                  </PwaBoundary>
                </SupportSessionBoundary>
              </BrowserRouter>
            </AuthProvider>
          </ErrorBoundary>
        </QueryProvider>
      </LanguageProvider>
    </StrictMode>,
  );
});
