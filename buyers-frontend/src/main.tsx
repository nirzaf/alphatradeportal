import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "@alphatrade/shared/auth";
import { LanguageProvider } from "@alphatrade/shared";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </AuthProvider>
  </StrictMode>,
);
