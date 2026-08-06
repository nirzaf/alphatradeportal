import { useAuth } from "@alphatrade/shared/auth";

export default function AccountStatusScreen({ status }: { status: string }) {
  const { logout } = useAuth();
  const pending = status === "pending_approval" || status === "pending";
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <span className="dashEyebrow">ACCOUNT STATUS</span>
      <h2>{pending ? "Approval is pending" : "Portal access is unavailable"}</h2>
      <p>{pending ? "Your email and buyer profile are complete. An Alpha Trade Center administrator will review the application and email you when access is approved." : "Your portal account is currently unavailable. Contact an administrator if you believe this is incorrect."}</p>
      <button className="loginSubmit" onClick={() => void logout()}>Sign out</button>
    </div></section></main>
  );
}
