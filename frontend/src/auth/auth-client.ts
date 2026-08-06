import { createAuthClient } from "better-auth/react";
import { jwtClient, twoFactorClient } from "better-auth/client/plugins";

// Better Auth's generated client plugin types currently expose incompatible
// generic signatures between the React and browser plugin entrypoints.
const API_BASE = import.meta.env.VITE_API_URL || "/api";
export const authClient: any = createAuthClient({
  baseURL: `${API_BASE}/auth`,
  plugins: [jwtClient() as any, twoFactorClient() as any],
});
