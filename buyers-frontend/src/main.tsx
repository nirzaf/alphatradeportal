import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "@alphatrade/shared/auth";
import {
  ErrorBoundary,
  installClientDiagnostics,
  LanguageProvider,
  QueryProvider,
} from "@alphatrade/shared";
import App from "./App";
import "./index.css";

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
            <App />
          </AuthProvider>
        </ErrorBoundary>
      </QueryProvider>
    </LanguageProvider>
  </StrictMode>,
);
