import { useState } from "react";
import { createOnboardingProfile } from "@alphatrade/shared/api";
import { BrandLogo } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";

export default function ProfileSetupScreen() {
  const { refreshUser } = useAuth();
  const [form, setForm] = useState({ business_name: "", contact_name: "", phone: "", district: "", business_type: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await createOnboardingProfile(form);
      await refreshUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit your profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="loginPage">
      <section className="loginPanel profileSetupPanel">
        <div className="loginBox">
          <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
          <span className="dashEyebrow">BUYER REGISTRATION</span>
          <h2>Complete your trade profile</h2>
          <p>Your email is verified. Submit your business details for administrator approval.</p>
          <form onSubmit={submit}>
            {([
              ["business_name", "Business name", true],
              ["contact_name", "Contact name", true],
              ["phone", "Telephone", false],
              ["district", "District", false],
              ["business_type", "Business type", false],
            ] as const).map(([key, label, required]) => (
              <label key={key}>{label}
                <div className="loginInput"><input required={required} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></div>
              </label>
            ))}
            {error && <div className="loginError">{error}</div>}
            <button className="loginSubmit" disabled={saving}>{saving ? "Submitting…" : "Submit for approval"}</button>
          </form>
        </div>
      </section>
    </main>
  );
}
