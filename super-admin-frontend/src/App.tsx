import { useEffect, useState } from "react";
import { Activity, ClipboardList, Settings, ShieldAlert, Users } from "lucide-react";
import { BrandLogo, Dialog, ResponsiveTable, Toast, useLanguage, useToast } from "@alphatrade/shared";
import { getAccessTokenClaims, useAuth } from "@alphatrade/shared/auth";
import * as api from "@/api/superAdmin";

type Section = "overview" | "users" | "audit" | "settings" | "health";
const isSection = (value: string | null): value is Section => ["overview", "users", "audit", "settings", "health"].includes(value ?? "");

export default function App() {
  const { t } = useLanguage();
  const auth = useAuth();
  const { toast, showToast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  if (auth.loading) return <main className="appLoading">{t("loadingPortal")}</main>;
  if (!auth.user) {
    return <main className="loginPage"><section className="loginPanel"><form className="loginBox superAdminLogin" onSubmit={async event => {
      event.preventDefault(); setWorking(true); setError("");
      try { await auth.login(email, password); } catch (cause) { setError(cause instanceof Error ? cause.message : t("invalidCredentials")); } finally { setWorking(false); }
    }}><BrandLogo variant="white" /><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{t("superAdminAccess")}</h1><p>Use your authorized administrator credentials to continue.</p><label>{t("businessEmail")}<input name="email" type="email" autoComplete="email" spellCheck={false} value={email} onChange={event => setEmail(event.target.value)} required /></label><label>{t("password")}<input name="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label><button type="submit" disabled={working}>{working ? "Signing in…" : t("signIn")}</button>{error && <div className="apiError" role="alert" aria-live="polite">{error}</div>}</form></section></main>;
  }
  if (auth.user.role !== "super_admin") return <Denied onLogout={() => void auth.logout()} />;
  if (!auth.mfaEnabled) return <MfaRequired />;
  if (getAccessTokenClaims().super_admin_elevated !== true) {
    return <main className="loginPage"><section className="loginPanel"><div className="loginBox"><BrandLogo variant="white" /><h1>{t("superAdminVerification")}</h1><p>{t("superAdminVerificationDesc")}</p>{!otpSent ? <button disabled={working} onClick={() => void (async () => { setWorking(true); setError(""); try { await auth.requestSuperAdminOtp(); setOtpSent(true); } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to send code"); } finally { setWorking(false); } })()}>{t("sendVerificationCode")}</button> : <form onSubmit={event => void (async () => { event.preventDefault(); setWorking(true); setError(""); try { await auth.verifySuperAdminOtp(code); } catch (cause) { setError(cause instanceof Error ? cause.message : "Invalid code"); } finally { setWorking(false); } })()}><label>Verification code<input name="super-admin-otp" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} maxLength={6} required /></label><button disabled={working || code.length !== 6}>{t("verifyAndContinue")}</button></form>}{error && <div className="apiError" role="alert">{error}</div>}</div></section></main>;
  }
  return <Portal onLogout={() => void auth.logout()} showToast={showToast} toast={toast} />;
}

function Denied({ onLogout }: { onLogout: () => void }) { const { t } = useLanguage(); return <main className="loginPage"><section className="loginPanel"><div className="loginBox"><h1>{t("superAdminAccess")}</h1><p>Only designated Super Administrators can access this portal.</p><button onClick={onLogout}>{t("logout")}</button></div></section></main>; }
function MfaRequired() { const { t } = useLanguage(); return <main className="loginPage"><section className="loginPanel"><div className="loginBox"><h1>MFA enrollment required</h1><p>Set up TOTP from the Admin Console before using Super Admin access.</p><a href="https://admin.ckc-solution.com">{t("adminConsole")}</a></div></section></main>; }

function Portal({ onLogout, showToast, toast }: { onLogout: () => void; showToast: (message: string) => void; toast: string | null }) {
  const { t, formatDate } = useLanguage();
  const querySection = new URLSearchParams(window.location.search).get("section");
  const [section, setSection] = useState<Section>(isSection(querySection) ? querySection : "overview");
  const [userRows, setUserRows] = useState<api.ManagedUser[]>([]);
  const [audits, setAudits] = useState<api.Audit[]>([]);
  const [system, setSystem] = useState<Awaited<ReturnType<typeof api.health>> | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<{ title: string; run: (reason: string) => Promise<unknown> } | null>(null);
  const [error, setError] = useState("");

  const load = async () => { setError(""); try { if (section === "users" || section === "overview") setUserRows((await api.users(search)).items); if (section === "audit") setAudits(await api.audit()); if (section === "health" || section === "overview") setSystem(await api.health()); if (section === "settings") setValues((await api.settings()).values); } catch (cause) { setError(cause instanceof Error ? cause.message : t("unableLoad")); } };
  useEffect(() => { void load(); }, [section]);
  const navigate = (next: Section) => { setSection(next); window.history.replaceState(null, "", `?section=${next}`); };
  const navigation: Array<[Section, typeof Activity, string]> = [["overview", Activity, t("overview")], ["users", Users, t("allUsers")], ["audit", ShieldAlert, t("auditLogs")], ["settings", Settings, t("systemSettings")], ["health", ClipboardList, t("systemHealth")]];

  return <><a className="skipLink" href="#main-content">{t("skipToContent")}</a><header><a className="brand" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo /></a><span className="dashEyebrow">{t("superAdminPortal")}</span><button onClick={onLogout}>{t("logout")}</button></header><main id="main-content" className="superAdminShell"><nav className="superAdminNav" aria-label={t("superAdminPortal")}>{navigation.map(([key, Icon, label]) => <button type="button" key={key} className={section === key ? "active" : ""} onClick={() => navigate(key)}><Icon size={16} aria-hidden="true" />{label}</button>)}<a href="https://admin.ckc-solution.com">{t("adminConsole")}</a></nav><section className="superAdminContent"><div className="pageTitle"><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{navigation.find(item => item[0] === section)?.[2]}</h1></div>{error && <div className="apiError" role="alert">{error}</div>}{section === "overview" && <div className="metricsGrid"><article className="metricCard"><p>{t("allUsers")}</p><h3>{userRows.length}</h3></article><article className="metricCard"><p>{t("systemHealth")}</p><h3>{system?.status ?? "…"}</h3></article><article className="metricCard"><p>Outbox</p><h3>{system?.outboxPending ?? "…"}</h3></article></div>}{section === "users" && <><div className="listToolbar"><input name="user-search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t("searchBuyers")} /><button type="button" onClick={() => void load()}>{t("refresh")}</button></div><ResponsiveTable<api.ManagedUser> rows={userRows} getRowKey={row => row.auth_user_id} loading={false} empty={<span>{t("noBuyers")}</span>} columns={[{ key: "identity", label: t("contact"), render: row => <><b>{row.name || row.email}</b><small>{row.email}</small></> }, { key: "role", label: t("role"), render: row => row.role || "unlinked" }, { key: "status", label: t("status"), render: row => row.status || "profile required" }, { key: "mfa", label: "MFA", render: row => row.mfa_enabled ? "Enabled" : "Not enrolled" }, { key: "actions", label: t("actions"), render: row => row.id ? <div className="tableActions"><button onClick={() => setAction({ title: t("disableAccount"), run: reason => api.statusChange(row.id!, "disabled", reason) })}>{t("disableAccount")}</button><button onClick={() => setAction({ title: t("resetMfa"), run: reason => api.mfaReset(row.id!, reason) })}>{t("resetMfa")}</button><button onClick={() => setAction({ title: t("resetPassword"), run: reason => api.passwordReset(row.id!, reason) })}>{t("resetPassword")}</button><button onClick={() => setAction({ title: t("revokeSessions"), run: reason => api.sessionsRevoke(row.id!, reason) })}>{t("revokeSessions")}</button></div> : null }]} /></>}{section === "audit" && <ResponsiveTable<api.Audit> rows={audits} getRowKey={(row, index) => `${row.event_type}-${row.created_at}-${index}`} loading={false} empty={<span>{t("noOrders")}</span>} columns={[{ key: "date", label: t("date"), render: row => row.created_at ? formatDate(row.created_at) : "" }, { key: "event", label: "Event", render: row => row.event_type }, { key: "source", label: "Source", render: row => row.source }, { key: "reason", label: t("superAdminReason"), render: row => row.reason || "—" }]} />}{section === "settings" && <form className="settingsForm" onSubmit={event => { event.preventDefault(); setAction({ title: t("saveSettings"), run: reason => api.saveSettings(values, reason) }); }}><label><input type="checkbox" checked={Boolean(values.buyer_maintenance_mode)} onChange={event => setValues(current => ({ ...current, buyer_maintenance_mode: event.target.checked }))} />{t("maintenanceMode")}</label><label><input type="checkbox" checked={Boolean(values.enable_inventory)} onChange={event => setValues(current => ({ ...current, enable_inventory: event.target.checked }))} />Inventory enforcement</label><label><input type="checkbox" checked={Boolean(values.outbox_flush_enabled)} onChange={event => setValues(current => ({ ...current, outbox_flush_enabled: event.target.checked }))} />Mail outbox delivery</label><button>{t("saveSettings")}</button></form>}{section === "health" && <><button type="button" onClick={() => void load()}>{t("refresh")}</button><div className="healthStats">{Object.entries(system?.checks ?? {}).map(([key, value]) => <span key={key}><b>{key}</b><small>{value}</small></span>)}</div><button type="button" onClick={() => setAction({ title: "Retry failed mail", run: reason => api.outboxRetry(reason) })}>Retry failed mail</button></>}</section></main>{action && <ReasonDialog title={action.title} onClose={() => setAction(null)} onConfirm={async reason => { try { await action.run(reason); setAction(null); showToast(t("profileSaved")); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : t("unableLoad")); } }} />}{toast && <Toast message={toast} />}</>;
}

function ReasonDialog({ title, onClose, onConfirm }: { title: string; onClose: () => void; onConfirm: (reason: string) => void }) { const { t } = useLanguage(); const [reason, setReason] = useState(""); return <Dialog kicker={t("superAdminPortal")} title={title} closeLabel={t("close")} onClose={onClose}><form onSubmit={event => { event.preventDefault(); onConfirm(reason); }}><label>{t("superAdminReason")}<textarea name="reason" required value={reason} onChange={event => setReason(event.target.value)} rows={4} /></label><div className="modalActions"><button type="button" onClick={onClose}>{t("cancel")}</button><button className="reject" disabled={!reason.trim()}>{t("confirm")}</button></div></form></Dialog>; }
