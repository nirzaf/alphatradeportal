import { useEffect, useRef, useState } from "react";
import { Activity, CheckCircle2, ClipboardList, Clock3, ImagePlus, LogOut, Mail, Search, Settings, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { AsyncButton, BrandLogo, Dialog, LanguageSwitcher, Pagination, PasswordField, ResponsiveTable, Toast, useLanguage, useToast } from "@alphatrade/shared";
import { getAccessTokenClaims, useAuth } from "@alphatrade/shared/auth";
import * as api from "@/api/superAdmin";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";

type Section = "overview" | "users" | "audit" | "settings" | "health" | "enhancement";
const isSection = (value: string | null): value is Section => ["overview", "users", "audit", "settings", "health", "enhancement"].includes(value ?? "");

function buildEnhancementSettingsPayload(values: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    image_enhancement_enabled: Boolean(values.image_enhancement_enabled),
    image_enhancement_worker_enabled: Boolean(values.image_enhancement_worker_enabled),
    image_enhancement_model: String(values.image_enhancement_model || "gemini-3.1-flash-image"),
    image_enhancement_prompt: String(values.image_enhancement_prompt || ""),
    image_enhancement_output_size: Number(values.image_enhancement_output_size || 1200),
    image_enhancement_quality: Number(values.image_enhancement_quality || 88),
    image_enhancement_max_attempts: Number(values.image_enhancement_max_attempts || 3),
  };
  const apiKey = String(values.image_enhancement_api_key || "").trim();
  if (apiKey) payload.image_enhancement_api_key = apiKey;
  return payload;
}

export default function App() {
  const { t } = useLanguage();
  const auth = useAuth();
  const { toast, showToast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  if (auth.loading) return <main className="appLoading">{t("loadingPortal")}</main>;
  if (!auth.user) {
    return <main className="loginPage"><section className="loginPanel"><form className="loginBox superAdminLogin" onSubmit={async event => {
      event.preventDefault(); setWorking(true); setError("");
      try { await auth.login(email, password); } catch (cause) { setError(cause instanceof Error ? cause.message : t("invalidCredentials")); } finally { setWorking(false); }
    }}><BrandLogo variant="white" /><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{t("superAdminAccess")}</h1><p>Use your authorized administrator credentials to continue.</p><label>{t("businessEmail")}<input name="email" type="email" autoComplete="email" spellCheck={false} value={email} onChange={event => setEmail(event.target.value)} required /></label><label>{t("password")}<PasswordField name="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label><AsyncButton type="submit" pending={working} pendingLabel={t("signingIn")}>{t("signIn")}</AsyncButton>{error && <div className="apiError" role="alert" aria-live="polite">{error}</div>}</form></section></main>;
  }
  if (auth.user.role !== "super_admin") return <Denied onLogout={() => void auth.logout()} />;
  if (!auth.user.email) return <Denied onLogout={() => void auth.logout()} />;
  if (getAccessTokenClaims().super_admin_elevated !== true) {
    return <EmailOtpGate email={auth.user.email} />;
  }
  return <Portal onLogout={() => void auth.logout()} showToast={showToast} toast={toast} />;
}

function EmailOtpGate({ email }: { email: string }) {
  const { t } = useLanguage();
  const { requestSuperAdminOtp, verifySuperAdminOtp, logout } = useAuth();
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [working, setWorking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const maskedEmail = email.replace(/^(.{2}).*(@.*)$/, "$1••••$2");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown > 0]);

  const sendCode = async () => {
    if (working || cooldown > 0) return;
    setWorking(true);
    setCooldown(60);
    setError("");
    try {
      await requestSuperAdminOtp();
      setOtpSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("otpSendFailed"));
    } finally {
      setWorking(false);
    }
  };

  const verifyCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      await verifySuperAdminOtp(code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("otpInvalid"));
    } finally {
      setWorking(false);
    }
  };

  return <main className="superAdminAuthPage">
    <section className="superAdminOtpCard" aria-labelledby="otp-title">
      <header className="superAdminOtpBrand"><BrandLogo variant="white" /><span><b>ALPHA TRADE CENTRE</b><small>{t("superAdminPortal")}</small></span></header>
      <div className="superAdminOtpBody">
        <div className="otpSecurityMark" aria-hidden="true"><ShieldCheck size={27} /></div>
        <span className="dashEyebrow">{t("secureVerification")}</span>
        <h1 id="otp-title">{otpSent ? t("checkYourEmail") : t("verifyYourIdentity")}</h1>
        <p>{otpSent ? t("otpSentDesc") : t("superAdminVerificationDesc")}</p>
        <div className="otpDestination"><Mail size={18} aria-hidden="true" /><div><small>{t("codeDeliveryAddress")}</small><b>{maskedEmail}</b></div>{otpSent && <CheckCircle2 size={19} aria-label={t("codeSent")} />}</div>
        {!otpSent ? <AsyncButton className="otpPrimaryButton" type="button" pending={working} pendingLabel={t("sendingCode")} disabled={cooldown > 0} onClick={() => void sendCode()}>{cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("sendVerificationCode")}</AsyncButton> : <form className="otpForm" onSubmit={verifyCode}><label htmlFor="super-admin-otp">{t("verificationCode")}</label><input id="super-admin-otp" name="super-admin-otp" type="text" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} pattern="[0-9]{6}" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} maxLength={6} placeholder="000000" required /><AsyncButton className="otpPrimaryButton" type="submit" pending={working} pendingLabel={t("verifyingCode")}>{t("verifyAndContinue")}</AsyncButton><div className="otpResendRow"><span>{t("didNotReceiveCode")}</span><button type="button" disabled={working || cooldown > 0} onClick={() => void sendCode()}>{cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("resendCode")}</button></div></form>}
        {error && <div className="superAdminOtpError" role="alert" aria-live="polite">{error}</div>}
        <div className="otpSecurityNote"><Clock3 size={16} aria-hidden="true" /><span>{t("otpExpiryNotice")}</span></div>
      </div>
      <footer className="superAdminOtpFooter"><span><ShieldCheck size={14} aria-hidden="true" />{t("secureSessionNotice")}</span><AsyncButton type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void logout().finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton></footer>
    </section>
  </main>;
}

function Denied({ onLogout }: { onLogout: () => void | Promise<void> }) { const { t } = useLanguage(); const [loggingOut, setLoggingOut] = useState(false); return <main className="loginPage"><section className="loginPanel"><div className="loginBox"><h1>{t("superAdminAccess")}</h1><p>Only designated Super Administrators can access this portal.</p><AsyncButton pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void Promise.resolve(onLogout()).finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton></div></section></main>; }

function Portal({ onLogout, showToast, toast }: { onLogout: () => void; showToast: (message: string) => void; toast: string | null }) {
  const { t, formatDate } = useLanguage();
  const baseDomain = import.meta.env.VITE_BASE_DOMAIN || window.location.hostname.replace(/^superadmin\./, "");
  const querySection = new URLSearchParams(window.location.search).get("section");
  const [section, setSection] = useState<Section>(isSection(querySection) ? querySection : "overview");
  const [userRows, setUserRows] = useState<api.ManagedUser[]>([]);
  const [audits, setAudits] = useState<api.Audit[]>([]);
  const [userPage, setUserPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [userTotal, setUserTotal] = useState(0);
  const [auditTotal, setAuditTotal] = useState(0);
  const [system, setSystem] = useState<Awaited<ReturnType<typeof api.health>> | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [search, setSearch] = useState("");
  const [enhancementTargets, setEnhancementTargets] = useState("");
  const [action, setAction] = useState<{ title: string; run: (reason: string) => Promise<unknown> } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const navTriggerRef = useRef<HTMLButtonElement>(null);
  const loadId = useRef(0);

  const load = async (isSearch = false) => {
    const currentLoad = ++loadId.current;
    setLoading(true); if (isSearch) setSearching(true); setError("");
    try {
      if (section === "overview") {
        const [users, health] = await Promise.all([api.users({ search, page: userPage }), api.health()]);
        if (currentLoad !== loadId.current) return;
        setUserRows(users.items); setUserTotal(users.totalCount); setSystem(health);
      } else if (section === "users") { const users = await api.users({ search, page: userPage }); setUserRows(users.items); setUserTotal(users.totalCount); }
      else if (section === "audit") { const auditPageData = await api.audit(auditPage); setAudits(auditPageData.items); setAuditTotal(auditPageData.totalCount); }
      else if (section === "health") setSystem(await api.health());
      else if (section === "settings") setValues((await api.settings()).values);
      else if (section === "enhancement") { const health = await api.health(); setSystem(health); setValues(health.settings); }
    } catch (cause) { if (currentLoad === loadId.current) setError(cause instanceof Error ? cause.message : t("unableLoad")); }
    finally { if (currentLoad === loadId.current) { setLoading(false); setSearching(false); } }
  };
  useEffect(() => {
    void load();
    return () => { loadId.current += 1; };
  }, [section, userPage, auditPage]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMobileNavOpen(false);
      window.requestAnimationFrame(() => navTriggerRef.current?.focus());
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [mobileNavOpen]);

  const closeMobileNav = () => {
    setMobileNavOpen(false);
    window.requestAnimationFrame(() => navTriggerRef.current?.focus());
  };
  const navigate = (next: Section) => { setSection(next); window.history.replaceState(null, "", `?section=${next}`); if (mobileNavOpen) closeMobileNav(); };
  const navigation: Array<[Section, typeof Activity, string]> = [["overview", Activity, t("overview")], ["users", Users, t("allUsers")], ["audit", ShieldAlert, t("auditLogs")], ["enhancement", ImagePlus, t("imageEnhancement")], ["settings", Settings, t("systemSettings")], ["health", ClipboardList, t("systemHealth")]];

  const currentTitle = navigation.find(item => item[0] === section)?.[2];
  const statusClass = (value: string | null) => `superAdminStatus ${value?.replaceAll("_", "-") || "unlinked"}`;

  return <div className="superAdminApp">
    <a className="skipLink" href="#main-content">{t("skipToContent")}</a>
    <header className="superAdminHeader">
      <SuperAdminNavTrigger mobileNavOpen={mobileNavOpen} triggerRef={navTriggerRef} onToggle={() => setMobileNavOpen(value => !value)} />
      <a className="superAdminBrand" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo /><span><b>ALPHA TRADE CENTRE</b><small>{t("superAdminPortal")}</small></span></a>
      <div className="superAdminHeaderActions"><span className="secureSession"><ShieldAlert size={15} aria-hidden="true" /> {t("elevatedSession")}</span><LanguageSwitcher /><AsyncButton className="secondaryButton" type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void Promise.resolve(onLogout()).finally(() => setLoggingOut(false)); }}><LogOut size={16} aria-hidden="true" />{t("logout")}</AsyncButton></div>
    </header>
    <div className="superAdminShell">
      <SuperAdminNavigation section={section} navigation={navigation} baseDomain={baseDomain} mobileNavOpen={mobileNavOpen} onClose={closeMobileNav} onNavigate={next => { if (isSection(next)) navigate(next); }} />
      <main id="main-content" className="superAdminContent">
        <div className="superAdminPageHeader"><div><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{currentTitle}</h1><p>{t("secureOpsDesc")}</p></div><AsyncButton className="secondaryButton" type="button" pending={loading} pendingLabel={t("loadingPortal")} onClick={() => void load()}>{t("refresh")}</AsyncButton></div>
        {error && <div className="superAdminError" role="alert"><div><b>Unable to load this workspace</b><span>{error}</span></div><AsyncButton type="button" pending={loading} pendingLabel={t("loadingPortal")} onClick={() => void load()}>{t("refresh")}</AsyncButton></div>}
        {section === "overview" && <div className="metricsGrid"><article className="superAdminMetric"><span>{t("allUsers")}</span><strong>{loading ? "—" : userRows.length}</strong><small>Across every role and account state</small></article><article className="superAdminMetric"><span>{t("systemHealth")}</span><strong className={system?.status === "healthy" ? "healthy" : ""}>{loading ? "—" : system?.status ?? "Unknown"}</strong><small>Live infrastructure readiness</small></article><article className="superAdminMetric"><span>Mail outbox</span><strong>{loading ? "—" : system?.outboxPending ?? 0}</strong><small>Messages awaiting delivery</small></article></div>}
        {section === "users" && <section className="superAdminPanel"><form className="superAdminToolbar" onSubmit={event => { event.preventDefault(); void load(true); }}><label className="superAdminSearch"><Search size={17} aria-hidden="true" /><span className="srOnly">{t("searchUsers")}</span><input name="user-search" value={search} onChange={event => setSearch(event.target.value)} placeholder={`${t("searchUsers")}…`} /></label><AsyncButton className="primaryButton" type="submit" pending={searching} pendingLabel={t("loadingUsers")}>{t("searchUsers")}</AsyncButton></form><ResponsiveTable<api.ManagedUser> rows={userRows} getRowKey={row => row.auth_user_id} loading={loading} loadingLabel={t("loadingUsers")} empty={<span>{t("noUsersMatch")}</span>} columns={[{ key: "identity", label: t("contact"), render: row => { const identity = row.name || row.email || "?"; return <div className="identityCell"><span>{identity.slice(0, 1).toUpperCase()}</span><div><b>{identity}</b>{row.email && <small>{row.email}</small>}</div></div>; } }, { key: "role", label: t("role"), render: row => <span className="roleLabel">{row.role?.replaceAll("_", " ") || "Unlinked"}</span> }, { key: "status", label: t("status"), render: row => <span className={statusClass(row.status)}>{row.status?.replaceAll("_", " ") || t("profileRequired")}</span> }, { key: "mfa", label: t("mfa"), render: row => <span className={statusClass(row.mfa_enabled ? "active" : "pending")}>{row.mfa_enabled ? t("enabled") : t("notEnrolled")}</span> }, { key: "actions", label: t("actions"), className: "actionsCell", render: row => row.id ? <div className="tableActions"><button disabled={actionPending} className="dangerGhost" onClick={() => setAction({ title: t("disableAccount"), run: reason => api.statusChange(row.id!, "disabled", reason) })}>{t("disableAccount")}</button><button disabled={actionPending} onClick={() => setAction({ title: t("resetMfa"), run: reason => api.mfaReset(row.id!, reason) })}>{t("resetMfa")}</button><button disabled={actionPending} onClick={() => setAction({ title: t("resetPassword"), run: reason => api.passwordReset(row.id!, reason) })}>{t("resetPassword")}</button><button disabled={actionPending} onClick={() => setAction({ title: t("revokeSessions"), run: reason => api.sessionsRevoke(row.id!, reason) })}>{t("revokeSessions")}</button></div> : null }]} /></section>}
        {section === "audit" && <section className="superAdminPanel"><ResponsiveTable<api.Audit> rows={audits} getRowKey={(row, index) => `${row.event_type}-${row.created_at}-${index}`} loading={loading} loadingLabel="Loading audit activity…" empty={<span>No audit activity is available.</span>} columns={[{ key: "date", label: t("date"), render: row => row.created_at ? formatDate(row.created_at) : "" }, { key: "event", label: "Event", render: row => <b>{row.event_type.replaceAll("_", " ")}</b> }, { key: "source", label: "Source", render: row => row.source }, { key: "reason", label: t("superAdminReason"), render: row => row.reason || "—" }]} /></section>}
        {section === "settings" && <form className="settingsForm" onSubmit={event => { event.preventDefault(); setAction({ title: t("saveSettings"), run: reason => api.saveSettings(values, reason) }); }}><div><h2>Runtime controls</h2><p>Changes take effect immediately and are recorded in the audit trail.</p></div><label><input type="checkbox" checked={Boolean(values.buyer_maintenance_mode)} onChange={event => setValues(current => ({ ...current, buyer_maintenance_mode: event.target.checked }))} /><span><b>{t("maintenanceMode")}</b><small>Temporarily make buyer operations read-only.</small></span></label><label><input type="checkbox" checked={Boolean(values.enable_inventory)} onChange={event => setValues(current => ({ ...current, enable_inventory: event.target.checked }))} /><span><b>Inventory enforcement</b><small>Require stock availability for order submission.</small></span></label><label><input type="checkbox" checked={Boolean(values.outbox_flush_enabled)} onChange={event => setValues(current => ({ ...current, outbox_flush_enabled: event.target.checked }))} /><span><b>Mail outbox delivery</b><small>Allow queued business mail to be delivered.</small></span></label><button className="primaryButton">{t("saveSettings")}</button></form>}
        {section === "enhancement" && <section className="superAdminPanel imageEnhancementWorkspace"><div className="workspaceIntro"><div><span className="dashEyebrow">{t("imageEnhancement")}</span><h2>{t("imageEnhancementControl")}</h2><p>{t("imageEnhancementControlDesc")}</p></div><span className={`superAdminStatus ${system?.checks.gemini === "configured" ? "active" : "pending"}`}>{system?.checks.gemini ?? t("loadingPortal")}</span></div><form className="enhancementConfigForm" onSubmit={event => { event.preventDefault(); setAction({ title: t("saveImageEnhancementSettings"), run: reason => api.saveSettings(buildEnhancementSettingsPayload(values), reason) }); }}><label><input type="checkbox" checked={Boolean(values.image_enhancement_enabled)} onChange={event => setValues(current => ({ ...current, image_enhancement_enabled: event.target.checked }))} /><span><b>{t("imageEnhancementEnabled")}</b><small>{t("imageEnhancementEnabledDesc")}</small></span></label><label><input type="checkbox" checked={Boolean(values.image_enhancement_worker_enabled)} onChange={event => setValues(current => ({ ...current, image_enhancement_worker_enabled: event.target.checked }))} /><span><b>{t("imageEnhancementWorker")}</b><small>{t("imageEnhancementWorkerDesc")}</small></span></label><div className="enhancementConfigGrid"><label><span>{t("geminiModel")}</span><input name="gemini-model" value={String(values.image_enhancement_model || "gemini-3.1-flash-image")} onChange={event => setValues(current => ({ ...current, image_enhancement_model: event.target.value }))} /></label><label><span>{t("outputSize")}</span><select name="output-size" value={String(values.image_enhancement_output_size || 1200)} onChange={event => setValues(current => ({ ...current, image_enhancement_output_size: Number(event.target.value) }))}><option value="1024">1024 × 1024</option><option value="1200">1200 × 1200</option><option value="2048">2048 × 2048</option></select></label><label><span>{t("webpQuality")}</span><input name="webp-quality" type="number" min="60" max="95" value={Number(values.image_enhancement_quality || 88)} onChange={event => setValues(current => ({ ...current, image_enhancement_quality: Number(event.target.value) }))} /></label><label><span>{t("maxRetries")}</span><input name="max-retries" type="number" min="1" max="5" value={Number(values.image_enhancement_max_attempts || 3)} onChange={event => setValues(current => ({ ...current, image_enhancement_max_attempts: Number(event.target.value) }))} /></label></div><label className="enhancementPromptField"><span>{t("enhancementPrompt")}</span><textarea name="enhancement-prompt" rows={6} value={String(values.image_enhancement_prompt || "")} onChange={event => setValues(current => ({ ...current, image_enhancement_prompt: event.target.value }))} /></label><label className="enhancementSecretField"><span>{t("geminiApiKey")}</span><input name="gemini-api-key" type="password" autoComplete="new-password" value={String(values.image_enhancement_api_key || "")} onChange={event => setValues(current => ({ ...current, image_enhancement_api_key: event.target.value }))} placeholder={values.image_enhancement_api_key_configured ? t("geminiApiKeyConfigured") : t("geminiApiKeyPlaceholder")} /><small>{t("geminiApiKeyHint")}</small></label><AsyncButton className="primaryButton" type="submit" pending={actionPending} pendingLabel={t("saving")}>{t("saveImageEnhancementSettings")}</AsyncButton></form><div className="enhancementSummary"><article><span>{t("enhancementQueued")}</span><strong>{system?.imageEnhancement.queued ?? "—"}</strong></article><article><span>{t("enhancementProcessing")}</span><strong>{system?.imageEnhancement.processing ?? "—"}</strong></article><article><span>{t("enhancementFailed")}</span><strong>{system?.imageEnhancement.failed ?? "—"}</strong></article></div><form className="enhancementReprocessForm" onSubmit={event => { event.preventDefault(); const ids = enhancementTargets.split(",").map(value => Number(value.trim())).filter(value => Number.isInteger(value) && value > 0); if (!ids.length) { setError(t("enterProductIds")); return; } setAction({ title: t("reprocessImageEnhancements"), run: reason => api.reprocessImageEnhancements([...new Set(ids)], reason) }); }}><label><span>{t("productIds")}</span><input name="product-ids" inputMode="numeric" value={enhancementTargets} onChange={event => setEnhancementTargets(event.target.value)} placeholder={t("productIdsPlaceholder")} /><small>{t("productIdsHint")}</small></label><AsyncButton className="primaryButton" type="submit" pending={actionPending} pendingLabel={t("queueingEnhancement")}>{t("reprocessImageEnhancements")}</AsyncButton></form>{system?.imageEnhancement.lastError && <div className="superAdminError" role="status"><span>{t("lastEnhancementFailure")}: {system.imageEnhancement.lastError}</span></div>}</section>}
        {section === "health" && <section className="superAdminPanel healthPanel"><div className="healthGrid">{Object.entries(system?.checks ?? {}).map(([key, value]) => <article key={key}><span className={value === "ok" || value === "configured" ? "healthDot ok" : "healthDot"} aria-hidden="true" /><div><b>{key.replaceAll("_", " ")}</b><small>{value}</small></div></article>)}</div><button className="secondaryButton" type="button" onClick={() => setAction({ title: t("retryFailedMail"), run: reason => api.outboxRetry(reason) })}>{t("retryFailedMail")}</button></section>}
        {section === "users" && <Pagination page={userPage} pageSize={10} totalCount={userTotal} onPageChange={setUserPage} disabled={loading} />}
        {section === "audit" && <Pagination page={auditPage} pageSize={10} totalCount={auditTotal} onPageChange={setAuditPage} disabled={loading} />}
      </main>
    </div>
    {action && <ReasonDialog title={action.title} pending={actionPending} onClose={() => { if (!actionPending) setAction(null); }} onConfirm={async reason => { if (actionPending) return; setActionPending(true); try { await action.run(reason); setAction(null); showToast(t("profileSaved")); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : t("unableLoad")); } finally { setActionPending(false); } }} />}{toast && <Toast message={toast} />}
  </div>;
}

function ReasonDialog({ title, pending, onClose, onConfirm }: { title: string; pending: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) { const { t } = useLanguage(); const [reason, setReason] = useState(""); return <Dialog kicker={t("superAdminPortal")} title={title} closeLabel={t("close")} onClose={onClose}><form onSubmit={event => { event.preventDefault(); void onConfirm(reason); }} aria-busy={pending}><label>{t("superAdminReason")}<textarea name="reason" required disabled={pending} value={reason} onChange={event => setReason(event.target.value)} rows={4} /></label><div className="modalActions"><button type="button" disabled={pending} onClick={onClose}>{t("cancel")}</button><AsyncButton className="reject" type="submit" pending={pending} pendingLabel={t("saving")}>{t("confirm")}</AsyncButton></div></form></Dialog>; }
