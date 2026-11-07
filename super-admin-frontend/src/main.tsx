import { LogoutNotice } from "@alphatrade/shared";
import { PwaBoundary } from "@alphatrade/shared/pwa";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "@alphatrade/shared/auth";
import { ErrorBoundary, LanguageProvider, QueryProvider } from "@alphatrade/shared";
import App from "./App";
import "./index.css";
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>
        <ErrorBoundary>
          <AuthProvider>
            <PwaBoundary
              enabled={import.meta.env.PROD && !import.meta.env.PWA_REMOVING}
              portal="super_admin"
              release={import.meta.env.VITE_RELEASE_SHA}
              buildId={import.meta.env.VITE_BUILD_ID}
              deploymentGeneration={import.meta.env.VITE_DEPLOYMENT_GENERATION}
            >
              <LogoutNotice />
              <App />
            </PwaBoundary>
          </AuthProvider>
        </ErrorBoundary>
      </QueryProvider>
    </LanguageProvider>
  </StrictMode>,
);
