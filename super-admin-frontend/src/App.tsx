import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Activity, Archive, Ban, CircleCheck, ClipboardList, Database, Download, ImagePlus, KeyRound, LockKeyhole, LogOut, Mail, RefreshCw, RotateCcw, Save, ScrollText, Search, Settings, ShieldAlert, ShieldCheck, ShieldMinus, ShieldOff, ShieldPlus, ShoppingCart, SlidersHorizontal, Users } from "lucide-react";
import { AsyncButton, BrandLogo, Dialog, IconButton, LanguageSwitcher, Pagination, PasswordField, ResponsiveTable, Toast, useLanguage, useToast } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { authClient, getAccessTokenClaims, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, useAuth } from "@alphatrade/shared/auth";
import * as api from "@/api/superAdmin";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";
import DatabasePanel from "@/components/DatabasePanel";
import LogsPanel from "@/components/LogsPanel";

type Section = "overview" | "users" | "orders" | "database" | "logs" | "audit" | "settings" | "health" | "enhancement";
type PrivilegedAction = { title: string; confirmation: string; run: (input: api.Confirmation) => Promise<unknown> };
const sections: Section[] = ["overview", "users", "orders", "database", "logs", "audit", "settings", "health", "enhancement"];
const isSection = (value: string | null): value is Section => sections.includes(value as Section);
const editableSettingKeys = new Set(["buyer_maintenance_mode", "enable_inventory", "outbox_flush_enabled", "outbox_flush_interval_seconds", "outbox_flush_batch_size", "idempotency_ttl_hours", "image_enhancement_enabled", "image_enhancement_model", "image_enhancement_output_size", "image_enhancement_quality", "image_enhancement_max_attempts", "image_enhancement_worker_enabled", "image_enhancement_prompt"]);

function editableSettings(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => editableSettingKeys.has(key)));
}

export default function App() {
  const auth = useAuth();
  const { t } = useLanguage();
  const [stepUpRequired, setStepUpRequired] = useState(false);
  if (window.location.pathname === "/reset-password") return <ResetPasswordScreen />;
  if (auth.loading) return <main className="appLoading">{t("loadingPortal")}</main>;
  if (!auth.user) return <LoginScreen />;
  if (auth.user.role !== "super_admin" || !auth.user.email) return <Denied />;
  const claims = getAccessTokenClaims();
  const readElevationExpired = claims.super_admin_elevated !== true || Number(claims.super_admin_elevated_until || 0) <= Date.now() / 1000;
  if (readElevationExpired || stepUpRequired) return <EmailOtpGate email={auth.user.email} onVerified={() => setStepUpRequired(false)} />;
  return <Portal onStepUpRequired={() => setStepUpRequired(true)} />;
}

function LoginScreen() {
  const { t } = useLanguage();
  const { login } = useAuth();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [error, setError] = useState(""); const [working, setWorking] = useState(false); const [resetSent, setResetSent] = useState(false);
  const requestReset = async () => {
    if (!email.trim()) return setError(t("businessEmail"));
    setWorking(true); setError("");
    try {
      const result = await authClient.requestPasswordReset({ email: email.trim().toLowerCase(), redirectTo: `${window.location.origin}/reset-password` });
      if (result.error) throw new Error(result.error.message);
      setResetSent(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("otpSendFailed")); }
    finally { setWorking(false); }
  };
  return <main className="loginPage"><section className="loginPanel"><form className="loginBox superAdminLogin" onSubmit={async event => {
    event.preventDefault(); setWorking(true); setError("");
    try { await login(email, password); } catch (cause) { setError(cause instanceof Error ? cause.message : t("invalidCredentials")); } finally { setWorking(false); }
  }}><BrandLogo variant="white" /><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{t("superAdminAccess")}</h1><p>{t("issuedCredentials")}</p><label>{t("businessEmail")}<input name="email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required /></label><PasswordField label={t("password")} name="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /><AsyncButton type="submit" pending={working} pendingLabel={t("signingIn")}>{t("signIn")}</AsyncButton><button type="button" disabled={working} onClick={() => void requestReset()}>{t("forgotPassword")}</button>{resetSent && <div className="loginMessage">{t("passwordResetSentNotice")}</div>}{error && <div className="apiError" role="alert">{error}</div>}</form></section></main>;
}

function ResetPasswordScreen() {
  const { t } = useLanguage(); const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState(""); const [confirmation, setConfirmation] = useState(""); const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  return <main className="loginPage"><section className="loginPanel"><form className="loginBox" onSubmit={async event => { event.preventDefault(); setError(""); if (!token) return setError(t("resetLinkMissingToken")); if (password !== confirmation) return setError(t("passwordsDoNotMatch")); setSaving(true); try { const result = await authClient.resetPassword({ newPassword: password, token }); if (result.error) throw new Error(result.error.message); setMessage(t("passwordChangedSuccess")); } catch { setError(t("resetLinkInvalid")); } finally { setSaving(false); } }}><BrandLogo variant="white" /><span className="dashEyebrow">{t("passwordRecovery")}</span><h1>{t("chooseNewPassword")}</h1><p>{t("chooseNewPasswordDesc")}</p><PasswordField label={t("newPassword")} required minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} name="new-password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /><PasswordField label={t("confirmPassword")} required minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} name="confirm-password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} /><AsyncButton type="submit" pending={saving} pendingLabel={t("saving")}>{t("updatePassword")}</AsyncButton>{error && <div className="apiError" role="alert">{error}</div>}{message && <div className="loginMessage">{message}</div>}<button type="button" onClick={() => { window.location.href = "/"; }}>{t("backToSignIn")}</button></form></section></main>;
}

function EmailOtpGate({ email, onVerified }: { email: string; onVerified: () => void }) {
  const { t } = useLanguage(); const { requestSuperAdminOtp, verifySuperAdminOtp, logout } = useAuth();
  const codeInputId = useId();
  const [code, setCode] = useState(""); const [sent, setSent] = useState(false); const [working, setWorking] = useState(false); const [cooldown, setCooldown] = useState(0); const [error, setError] = useState("");
  useEffect(() => { if (cooldown <= 0) return; const timer = window.setInterval(() => setCooldown(value => Math.max(0, value - 1)), 1000); return () => window.clearInterval(timer); }, [cooldown > 0]);
  const send = async () => { if (working || cooldown > 0) return; setWorking(true); setError(""); try { await requestSuperAdminOtp(); setSent(true); setCooldown(60); } catch (cause) { setCooldown(0); setError(cause instanceof Error ? cause.message : t("otpSendFailed")); } finally { setWorking(false); } };
  const maskedEmail = email.replace(/^(.{2}).*(@.*)$/, "$1••••$2");
  const errorId = error ? `${codeInputId}-error` : undefined;
  const descriptionId = sent ? `${codeInputId}-description` : undefined;
  const inputDescription = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;

  return <main className="superAdminAuthPage">
    <section className="superAdminOtpCard" aria-labelledby="super-admin-otp-title">
      <header className="superAdminOtpBrand">
        <span className="otpBrandLogo"><BrandLogo /></span>
        <span><b>ALPHA TRADE CENTRE</b><small>{t("superAdminPortal")}</small></span>
      </header>
      <div className="superAdminOtpBody">
        <span className="otpSecurityMark" aria-hidden="true"><ShieldCheck size={27} /></span>
        <span className="dashEyebrow">{t("secureVerification")}</span>
        <h1 id="super-admin-otp-title">{sent ? t("checkYourEmail") : t("verifyYourIdentity")}</h1>
        <p>{sent ? t("otpSentDesc") : t("superAdminVerificationDesc")}</p>
        <div className="otpDestination">
          <Mail size={20} aria-hidden="true" />
          <div><small>{t("codeDeliveryAddress")}</small><b>{maskedEmail}</b></div>
          {sent && <CircleCheck size={20} aria-label={t("codeSent")} />}
        </div>
        {sent ? <form className="otpForm" onSubmit={async event => {
          event.preventDefault(); setWorking(true); setError("");
          try { await verifySuperAdminOtp(code); onVerified(); }
          catch (cause) { setError(cause instanceof Error ? cause.message : t("otpInvalid")); }
          finally { setWorking(false); }
        }}>
          <label htmlFor={codeInputId}>{t("verificationCode")}</label>
          <input id={codeInputId} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="••••••" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} aria-invalid={Boolean(error)} aria-describedby={inputDescription} disabled={working} autoFocus required />
          {error && <div id={errorId} className="superAdminOtpError" role="alert">{error}</div>}
          <AsyncButton className="otpPrimaryButton" type="submit" pending={working} pendingLabel={t("verifyingCode")} disabled={code.length !== 6}>{t("verifyAndContinue")}</AsyncButton>
          <div className="otpResendRow"><span>{t("didNotReceiveCode")}</span><button type="button" disabled={working || cooldown > 0} onClick={() => void send()}>{cooldown ? t("resendIn", { seconds: cooldown }) : t("resendCode")}</button></div>
          <div id={descriptionId} className="otpSecurityNote"><LockKeyhole size={16} aria-hidden="true" /><span>{t("otpExpiryNotice")}</span></div>
        </form> : <>
          <AsyncButton className="otpPrimaryButton" type="button" pending={working} pendingLabel={t("sendingCode")} onClick={() => void send()}>{t("sendVerificationCode")}</AsyncButton>
          {error && <div className="superAdminOtpError" role="alert">{error}</div>}
        </>}
      </div>
      <footer className="superAdminOtpFooter"><span><LockKeyhole size={14} aria-hidden="true" />{t("secureSessionNotice")}</span><button type="button" onClick={() => void logout()}>{t("logout")}</button></footer>
    </section>
  </main>;
}

function Denied() { const { t } = useLanguage(); const { logout } = useAuth(); return <main className="loginPage"><section className="loginPanel"><div className="loginBox"><h1>{t("superAdminAccess")}</h1><p>{t("accessUnavailableDesc")}</p><button onClick={() => void logout()}>{t("logout")}</button></div></section></main>; }

function Portal({ onStepUpRequired }: { onStepUpRequired: () => void }) {
  const { t, formatDate } = useLanguage(); const { logout } = useAuth(); const { toast, showToast } = useToast();
  const querySection = new URLSearchParams(window.location.search).get("section");
  const [section, setSection] = useState<Section>(isSection(querySection) ? querySection : "overview");
  const [users, setUsers] = useState<api.ManagedUser[]>([]); const [orders, setOrders] = useState<api.EligibleOrder[]>([]); const [audits, setAudits] = useState<api.Audit[]>([]);
  const [userTotal, setUserTotal] = useState(0); const [orderTotal, setOrderTotal] = useState(0); const [auditTotal, setAuditTotal] = useState(0);
  const [userPage, setUserPage] = useState(1); const [orderPage, setOrderPage] = useState(1); const [auditPage, setAuditPage] = useState(1);
  const [userFilters, setUserFilters] = useState({ search: "", role: "", status: "" }); const [orderFilters, setOrderFilters] = useState({ search: "", decision: "" }); const [auditFilters, setAuditFilters] = useState({ source: "", event_type: "", actor: "", target: "", date_from: "", date_to: "" });
  const [selected, setSelected] = useState<number[]>([]); const [settings, setSettings] = useState<Record<string, unknown>>({}); const [system, setSystem] = useState<Awaited<ReturnType<typeof api.health>> | null>(null);
  const [action, setAction] = useState<PrivilegedAction | null>(null); const [pending, setPending] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [mobileNavOpen, setMobileNavOpen] = useState(false); const navTriggerRef = useRef<HTMLButtonElement>(null); const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.localStorage.getItem("atc.superadmin.sidebarCollapsed") === "1");

  const load = useCallback(async () => { setLoading(true); setError(""); try {
    if (section === "overview") { const [result, health] = await Promise.all([api.users({ page: 1 }), api.health()]); setUsers(result.items); setUserTotal(result.totalCount); setSystem(health); }
    if (section === "users") { const result = await api.users({ page: userPage, ...userFilters }); setUsers(result.items); setUserTotal(result.totalCount); setSelected([]); }
    if (section === "orders") { const result = await api.orders({ page: orderPage, ...orderFilters }); setOrders(result.items); setOrderTotal(result.totalCount); }
    if (section === "audit") { const result = await api.audit({ page: auditPage, ...auditFilters }); setAudits(result.items); setAuditTotal(result.totalCount); }
    if (section === "settings") setSettings((await api.settings()).values);
    if (section === "health" || section === "enhancement") { const result = await api.health(); setSystem(result); setSettings(result.settings); }
  } catch (cause) { setError(cause instanceof Error ? cause.message : t("unableLoad")); } finally { setLoading(false); } }, [section, userPage, orderPage, auditPage, userFilters, orderFilters, auditFilters, t]);
  useEffect(() => { void load(); }, [load]);

  const runAction = async (input: api.Confirmation) => { if (!action || pending) return; setPending(true); setError(""); try { await action.run(input); setAction(null); showToast(t("profileSaved")); await load(); } catch (cause) { if (cause instanceof RequestError && ["SUPER_ADMIN_STEP_UP_REQUIRED", "SUPER_ADMIN_ELEVATION_EXPIRED", "SUPER_ADMIN_ELEVATION_REQUIRED"].includes(cause.code || "")) { onStepUpRequired(); } else setError(cause instanceof Error ? cause.message : t("unableLoad")); } finally { setPending(false); } };
  const userConfirmation = (row: api.ManagedUser) => row.email || `USER ${row.id}`;
  const healthCheckLabel = (value: string) => value === "database" ? t("healthDatabase") : value === "auth_service" ? t("healthAuthService") : value === "object_storage" ? t("healthObjectStorage") : value === "logs" ? t("healthLogs") : value === "gemini" ? t("healthGemini") : value;
  const healthValueLabel = (value: string) => value === "ok" ? t("healthy") : value === "configured" ? t("configured") : value === "disabled" ? t("disabled") : value === "timeout" ? t("timedOut") : value === "unavailable" ? t("unavailable") : value === "not_configured" ? t("notConfigured") : value;
  const navigate = (next: Section) => { setSection(next); window.history.replaceState(null, "", `?section=${next}`); setMobileNavOpen(false); };
  const navigation: Array<[Section, typeof Activity, string]> = [["overview", Activity, t("overview")], ["users", Users, t("allUsers")], ["orders", ShoppingCart, t("orders")], ["database", Database, t("databaseOperations")], ["logs", ScrollText, t("liveLogs")], ["audit", ShieldAlert, t("auditLogs")], ["enhancement", ImagePlus, t("imageEnhancement")], ["settings", Settings, t("systemSettings")], ["health", ClipboardList, t("systemHealth")]];

  return <div className="superAdminApp"><header className="superAdminHeader"><SuperAdminNavTrigger mobileNavOpen={mobileNavOpen} triggerRef={navTriggerRef} onToggle={() => setMobileNavOpen(value => !value)} /><BrandLogo /><div className="superAdminHeaderActions"><span className="secureSession"><ShieldCheck size={15} aria-hidden="true" />{t("elevatedSession")}</span><LanguageSwitcher /><button onClick={() => void logout()}><LogOut size={16} aria-hidden="true" />{t("logout")}</button></div></header><div className={`superAdminShell${sidebarCollapsed ? " sidebarCollapsed" : ""}`}><SuperAdminNavigation section={section} navigation={navigation} baseDomain={window.location.hostname.replace(/^superadmin\./, "")} mobileNavOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} onNavigate={value => isSection(value) && navigate(value)} collapsed={sidebarCollapsed} onToggleCollapsed={() => setSidebarCollapsed(value => { const next = !value; window.localStorage.setItem("atc.superadmin.sidebarCollapsed", next ? "1" : "0"); return next; })} /><main className="superAdminContent"><div className="superAdminPageHeader"><div><span className="dashEyebrow">{t("superAdminPortal")}</span><h1>{navigation.find(item => item[0] === section)?.[2]}</h1><p>{t("secureOpsDesc")}</p></div><IconButton pending={loading} pendingLabel={t("refreshing")} label={t("refreshData")} icon={<RefreshCw size={18} />} onClick={() => void load()} /></div>{error && <div className="superAdminError" role="alert">{error}</div>}
    {section === "overview" && <div className="metricsGrid"><article className="superAdminMetric"><span>{t("allUsers")}</span><strong>{loading ? "—" : userTotal}</strong></article><article className="superAdminMetric"><span>{t("systemHealth")}</span><strong className={system?.status === "ok" ? "healthy" : ""}>{system ? (system.status === "ok" ? t("healthy") : t("healthDegraded")) : "—"}</strong></article><article className="superAdminMetric"><span>{t("retryFailedMail")}</span><strong>{system?.outboxPending ?? "—"}</strong></article></div>}
    {section === "users" && <><section className="superAdminPanel"><form className="superAdminToolbar" onSubmit={event => { event.preventDefault(); setUserPage(1); void load(); }}><label><Search size={16} aria-hidden="true" /><input aria-label={t("searchUsers")} value={userFilters.search} onChange={event => setUserFilters(current => ({ ...current, search: event.target.value }))} placeholder={t("searchUsers")} /></label><select aria-label={t("role")} value={userFilters.role} onChange={event => setUserFilters(current => ({ ...current, role: event.target.value }))}><option value="">{t("role")}</option><option value="buyer">{t("buyer")}</option><option value="admin">{t("administrator")}</option><option value="super_admin">{t("superAdminPortal")}</option></select><select aria-label={t("status")} value={userFilters.status} onChange={event => setUserFilters(current => ({ ...current, status: event.target.value }))}><option value="">{t("allStatuses")}</option><option value="active">{t("active")}</option><option value="suspended">{t("suspended")}</option><option value="disabled">{t("disabled")}</option></select><button><Search size={15} aria-hidden="true" />{t("searchUsers")}</button></form>{selected.length > 0 && <div className="superAdminToolbar"><b>{selected.length} {t("selectedUsers")}</b>{["active", "suspended", "disabled"].map(status => <button key={status} onClick={() => setAction({ title: t("bulkUpdate"), confirmation: `UPDATE ${selected.length} USERS`, run: input => api.bulkStatusChange(selected, status, input) })}>{status === "active" ? <CircleCheck size={15} aria-hidden="true" /> : status === "suspended" ? <Ban size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}{status}</button>)}</div>}<ResponsiveTable rows={users} getRowKey={row => row.auth_user_id} loading={loading} loadingLabel={t("loadingUsers")} empty={<span>{t("noUsersMatch")}</span>} columns={[{ key: "select", label: "", render: row => row.id ? <input aria-label={`Select ${row.email || row.name}`} type="checkbox" checked={selected.includes(row.id)} onChange={event => setSelected(current => event.target.checked ? [...current, row.id!] : current.filter(id => id !== row.id))} /> : null }, { key: "identity", label: t("contact"), render: row => <div><b>{row.name || row.email}</b><small>{row.email}</small><small>{row.email_verified ? t("emailVerified") : t("emailUnverified")} · {row.session_count} {t("sessionsLabel")}</small></div> }, { key: "role", label: t("role"), render: row => row.role }, { key: "status", label: t("status"), render: row => row.status }, { key: "mfa", label: t("mfa"), render: row => row.mfa_enabled ? t("enabled") : t("notEnrolled") }, { key: "actions", label: t("actions"), render: row => row.id ? <div className="tableActions">{["active", "suspended", "disabled"].filter(status => status !== row.status).map(status => <button key={status} onClick={() => setAction({ title: `${t("status")}: ${status}`, confirmation: userConfirmation(row), run: input => api.statusChange(row.id!, status, input) })}>{status === "active" ? <CircleCheck size={15} aria-hidden="true" /> : status === "suspended" ? <Ban size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}{status}</button>)}{row.role === "admin" && <button onClick={() => setAction({ title: t("promoteSuperAdmin"), confirmation: userConfirmation(row), run: input => api.roleChange(row.id!, "super_admin", input) })}><ShieldPlus size={15} aria-hidden="true" />{t("promoteSuperAdmin")}</button>}{row.role === "super_admin" && <button onClick={() => setAction({ title: t("demoteAdmin"), confirmation: userConfirmation(row), run: input => api.roleChange(row.id!, "admin", input) })}><ShieldMinus size={15} aria-hidden="true" />{t("demoteAdmin")}</button>}<button onClick={() => setAction({ title: t("resetMfa"), confirmation: userConfirmation(row), run: input => api.mfaReset(row.id!, input) })}><ShieldOff size={15} aria-hidden="true" />{t("resetMfa")}</button><button onClick={() => setAction({ title: t("resetPassword"), confirmation: userConfirmation(row), run: input => api.passwordReset(row.id!, input) })}><KeyRound size={15} aria-hidden="true" />{t("resetPassword")}</button><button onClick={() => setAction({ title: t("revokeSessions"), confirmation: userConfirmation(row), run: input => api.sessionsRevoke(row.id!, input) })}><LogOut size={15} aria-hidden="true" />{t("revokeSessions")}</button></div> : null }]} /></section><Pagination page={userPage} pageSize={10} totalCount={userTotal} onPageChange={setUserPage} disabled={loading} /></>}
    {section === "orders" && <><section className="superAdminPanel"><form className="superAdminToolbar" onSubmit={event => { event.preventDefault(); setOrderPage(1); void load(); }}><input aria-label={t("searchOrders")} value={orderFilters.search} onChange={event => setOrderFilters(current => ({ ...current, search: event.target.value }))} placeholder={t("searchOrders")} /><select aria-label={t("status")} value={orderFilters.decision} onChange={event => setOrderFilters(current => ({ ...current, decision: event.target.value }))}><option value="">{t("allStatuses")}</option><option value="approved">{t("approve")}</option><option value="rejected">{t("rejected")}</option></select><button><Search size={15} aria-hidden="true" />{t("searchOrders")}</button></form><ResponsiveTable rows={orders} getRowKey={row => row.id} loading={loading} loadingLabel={t("loadingOrders")} empty={<span>{t("noOrders")}</span>} columns={[{ key: "order", label: t("order"), render: row => <div><b>{row.order_number}</b><small>{row.business}</small></div> }, { key: "status", label: t("status"), render: row => row.status }, { key: "impact", label: t("orderOverride"), render: row => <small>{t("inventoryImpact", { impact: row.impact.inventory })} · {t("buyerNotification")} · {t("emailOutbox")}</small> }, { key: "action", label: t("actions"), render: row => <button onClick={() => setAction({ title: t("orderOverride"), confirmation: row.order_number, run: input => api.overrideOrder(row.id, row.status === "approved" ? "rejected" : "approved", input) })}><RotateCcw size={15} aria-hidden="true" />{t("orderOverride")}</button> }]} /></section><Pagination page={orderPage} pageSize={10} totalCount={orderTotal} onPageChange={setOrderPage} disabled={loading} /></>}
    {section === "database" && <DatabasePanel baseDomain={window.location.hostname.replace(/^superadmin\./, "")} onNavigate={value => navigate(value)} />}
    {section === "logs" && <LogsPanel />}
    {section === "audit" && <><section className="superAdminPanel"><form className="superAdminToolbar" onSubmit={event => { event.preventDefault(); setAuditPage(1); void load(); }}><select aria-label={t("source")} value={auditFilters.source} onChange={event => setAuditFilters(current => ({ ...current, source: event.target.value }))}><option value="">{t("allSources")}</option><option value="business">{t("businessAudit")}</option><option value="auth">{t("authAudit")}</option></select><input aria-label={t("eventType")} value={auditFilters.event_type} onChange={event => setAuditFilters(current => ({ ...current, event_type: event.target.value }))} placeholder={t("eventType")} /><input aria-label={t("actorId")} value={auditFilters.actor} onChange={event => setAuditFilters(current => ({ ...current, actor: event.target.value }))} placeholder={t("actorId")} /><input aria-label={t("target")} value={auditFilters.target} onChange={event => setAuditFilters(current => ({ ...current, target: event.target.value }))} placeholder={t("target")} /><input aria-label={t("fromDate")} type="datetime-local" value={auditFilters.date_from} onChange={event => setAuditFilters(current => ({ ...current, date_from: event.target.value }))} /><input aria-label={t("toDate")} type="datetime-local" value={auditFilters.date_to} onChange={event => setAuditFilters(current => ({ ...current, date_to: event.target.value }))} /><button><SlidersHorizontal size={15} aria-hidden="true" />{t("filters")}</button><button type="button" onClick={() => void api.exportAudit(auditFilters)}><Download size={15} aria-hidden="true" />{t("exportCsv")}</button></form><ResponsiveTable rows={audits} getRowKey={(row, index) => `${row.event_type}-${row.created_at}-${index}`} loading={loading} loadingLabel={t("loadingPortal")} empty={<span>{t("noOrderUpdates")}</span>} columns={[{ key: "date", label: t("date"), render: row => row.created_at ? formatDate(row.created_at) : "" }, { key: "event", label: t("eventType"), render: row => row.event_type }, { key: "source", label: t("source"), render: row => row.source }, { key: "outcome", label: t("outcome"), render: row => row.outcome || "—" }, { key: "reason", label: t("superAdminReason"), render: row => row.reason || "—" }]} /></section><Pagination page={auditPage} pageSize={10} totalCount={auditTotal} onPageChange={setAuditPage} disabled={loading} /></>}
    {section === "settings" && <form className="settingsForm" onSubmit={event => { event.preventDefault(); setAction({ title: t("saveSettings"), confirmation: "APPLY SETTINGS", run: input => api.saveSettings(editableSettings(settings), input) }); }}>{["buyer_maintenance_mode", "enable_inventory", "outbox_flush_enabled"].map(key => <label key={key}><input type="checkbox" checked={Boolean(settings[key])} onChange={event => setSettings(current => ({ ...current, [key]: event.target.checked }))} /><span><b>{t(key === "buyer_maintenance_mode" ? "runtimeBuyerMaintenance" : key === "enable_inventory" ? "inventoryEnforcement" : "outboxDelivery")}</b></span></label>)}<button className="primaryButton"><Save size={16} aria-hidden="true" />{t("saveSettings")}</button></form>}
    {section === "enhancement" && <section className="superAdminPanel"><h2>{t("imageEnhancementControl")}</h2><p>{t("imageEnhancementControlDesc")}</p><div className="enhancementSummary"><article><span>{t("enhancementQueued")}</span><strong>{system?.imageEnhancement.queued ?? "—"}</strong></article><article><span>{t("enhancementProcessing")}</span><strong>{system?.imageEnhancement.processing ?? "—"}</strong></article><article><span>{t("enhancementFailed")}</span><strong>{system?.imageEnhancement.failed ?? "—"}</strong></article></div><button onClick={() => { const raw = window.prompt(t("productIds")) || ""; const ids = [...new Set(raw.split(",").map(Number).filter(Number.isInteger))]; if (ids.length) setAction({ title: t("reprocessImageEnhancements"), confirmation: `REPROCESS ${ids.length} PRODUCTS`, run: input => api.reprocessImageEnhancements(ids, input) }); }}><RefreshCw size={15} aria-hidden="true" />{t("reprocessImageEnhancements")}</button></section>}
    {section === "health" && <section className="superAdminPanel healthPanel"><div className="healthGrid">{Object.entries(system?.checks ?? {}).map(([key, value]) => <article key={key}><span className={value === "ok" || value === "configured" || value === "disabled" ? "healthDot ok" : "healthDot"} /><div><b>{healthCheckLabel(key)}</b><small>{healthValueLabel(value)}</small></div></article>)}</div><button onClick={() => setAction({ title: t("retryFailedMail"), confirmation: "RETRY OUTBOX", run: api.outboxRetry })}><RefreshCw size={15} aria-hidden="true" />{t("retryFailedMail")}</button></section>}
  </main></div>{action && <ConfirmationDialog action={action} pending={pending} onClose={() => !pending && setAction(null)} onConfirm={runAction} />}{toast && <Toast message={toast} />}</div>;
}

function ConfirmationDialog({ action, pending, onClose, onConfirm }: { action: PrivilegedAction; pending: boolean; onClose: () => void; onConfirm: (input: api.Confirmation) => Promise<void> }) {
  const { t } = useLanguage(); const [reason, setReason] = useState(""); const [confirmation, setConfirmation] = useState("");
  const valid = reason.trim().length >= 10 && reason.trim().length <= 500 && confirmation.trim().toLocaleLowerCase() === action.confirmation.toLocaleLowerCase();
  return <Dialog kicker={t("superAdminPortal")} title={action.title} closeLabel={t("close")} onClose={onClose}><form onSubmit={event => { event.preventDefault(); if (valid) void onConfirm({ reason: reason.trim(), confirmation: confirmation.trim() }); }}><p>{t("confirmAction")}</p><label>{t("superAdminReason")}<textarea minLength={10} maxLength={500} required disabled={pending} value={reason} onChange={event => setReason(event.target.value)} /></label><label>{t("typeConfirmation", { phrase: action.confirmation })}<input required disabled={pending} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label><div className="modalActions"><button type="button" disabled={pending} onClick={onClose}>{t("cancel")}</button><AsyncButton className="reject" type="submit" disabled={!valid} pending={pending}>{t("confirm")}</AsyncButton></div></form></Dialog>;
}
