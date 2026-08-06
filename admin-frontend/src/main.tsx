import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "@alphatrade/shared/auth";
import { LanguageProvider } from "@alphatrade/shared";
import App from "./App";
import "@alphatrade/shared/styles";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LanguageProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </LanguageProvider>
  </StrictMode>,
);
