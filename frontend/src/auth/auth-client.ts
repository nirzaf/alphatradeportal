import { createAuthClient } from "better-auth/react";
import { jwtClient, twoFactorClient } from "better-auth/client/plugins";

// Better Auth's generated client plugin types currently expose incompatible
// generic signatures between the React and browser plugin entrypoints.
export const authClient: any = createAuthClient({
  baseURL: `${window.location.origin}/api/auth`,
  plugins: [jwtClient() as any, twoFactorClient() as any],
});
