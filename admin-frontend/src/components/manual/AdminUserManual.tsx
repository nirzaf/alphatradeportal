import { useState, type ElementType } from "react";
import { useLanguage } from "@alphatrade/shared";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Package,
  Search,
  ShieldCheck,
  Store,
  Users,
} from "lucide-react";

type ManualDestination = "overview" | "orders" | "buyers" | "catalog";
type TopicId = ManualDestination | "security";

type Props = {
  onNavigate: (section: ManualDestination) => void;
};

type ScreenshotKind = "overview" | "buyers" | "orders" | "catalog" | "signin";

type Topic = {
  id: TopicId;
  icon: ElementType;
  title: string;
  description: string;
  steps: string[];
  screenshot: ScreenshotKind;
};

function ScreenshotPreview({
  kind,
  label,
}: {
  kind: ScreenshotKind;
  label: string;
}) {
  const { t, formatNumber } = useLanguage();
  const portalHost = window.location.host;

  return (
    <figure
      className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-card"
      aria-label={label}
    >
      <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <span className="size-2 rounded-full bg-[#ef6b6b]" aria-hidden="true" />
        <span className="size-2 rounded-full bg-[#e7b34c]" aria-hidden="true" />
        <span className="size-2 rounded-full bg-[#57b982]" aria-hidden="true" />
        <span className="ml-2 min-w-0 flex-1 truncate rounded-md bg-white px-2 py-1 text-[9px] font-semibold text-slate-400 shadow-sm">
          {portalHost}
        </span>
      </div>
      <div className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-lg bg-brand text-[10px] font-black text-white shadow-sm">
            ATC
          </span>
          <span className="text-xs font-extrabold tracking-wide text-ink">
            {t("adminConsole")}
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-extrabold text-emerald-700">
            <span
              className="size-1.5 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            {t("allSystemsOperational")}
          </span>
        </div>
      </div>

      <div className="grid min-h-64 grid-cols-[104px_1fr] gap-3 p-4 sm:grid-cols-[122px_1fr]">
        <div className="space-y-1.5 rounded-xl bg-slate-900 p-2">
          {[
            [BarChart3, t("overview")],
            [ClipboardList, t("orders")],
            [Users, t("buyer")],
            [Store, t("catalog")],
          ].map(([Icon, itemLabel], index) => (
            <span
              key={itemLabel as string}
              className={`flex min-h-8 items-center gap-2 rounded-lg px-2 text-[9px] font-bold ${index === 0 && kind === "overview" ? "bg-brand text-white" : "text-slate-400"}`}
            >
              {(() => {
                const NavigationIcon = Icon as ElementType;
                return <NavigationIcon size={13} aria-hidden="true" />;
              })()}
              <span className="truncate">{itemLabel as string}</span>
            </span>
          ))}
          <span className="mt-3 block border-t border-white/10 pt-3 text-[8px] font-bold text-slate-500">
            {t("adminSecurityNotice")}
          </span>
        </div>

        <div className="min-w-0 space-y-3">
          {kind === "signin" && (
            <div className="mx-auto max-w-xs space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <span className="block text-[10px] font-black uppercase tracking-[0.16em] text-brand">
                {t("adminSignInEyebrow")}
              </span>
              <span className="block text-sm font-black text-ink">
                {t("adminAccessOnly")}
              </span>
              <span className="block text-[9px] text-slate-500">
                {t("adminAccessOnlyHint")}
              </span>
              <span className="block h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-[9px] text-slate-400">
                {t("emailAddress")}
              </span>
              <span className="block h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-[9px] text-slate-400">
                {t("password")}
              </span>
              <span className="block h-9 rounded-lg bg-brand text-center py-2 text-[10px] font-extrabold text-white">
                {t("signIn")}
              </span>
            </div>
          )}
          {kind === "overview" && (
            <>
              <div className="flex items-center justify-between">
                <span className="h-3 w-28 rounded bg-slate-300" />
                <span className="h-6 w-14 rounded-lg bg-brand-soft" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  t("activeBuyers"),
                  t("pendingApprovals"),
                  t("totalOrders"),
                ].map((label, index) => (
                  <div
                    key={label}
                    className="rounded-xl border border-slate-200 bg-white p-2"
                  >
                    <span className="block truncate text-[10px] font-bold text-slate-500">
                      {label}
                    </span>
                    <span className="mt-2 block text-lg font-black tabular-nums text-slate-900">
                      {[1248, 18, 342].map(formatNumber)[index]}
                    </span>
                    <span
                      className={`mt-2 block h-1.5 w-full rounded ${index === 1 ? "bg-amber-300" : "bg-emerald-300"}`}
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <span className="h-16 rounded-xl border border-slate-200 bg-white" />
                <span className="h-16 rounded-xl border border-slate-200 bg-white" />
              </div>
            </>
          )}
          {kind === "buyers" && (
            <>
              <div className="flex items-center gap-2">
                <span className="flex h-9 flex-1 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[10px] text-slate-400 shadow-sm">
                  <Search size={11} aria-hidden="true" />
                  {t("searchBuyers")}
                </span>
                <span className="h-9 w-20 rounded-lg bg-slate-200" />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                <div className="flex items-center justify-between">
                  <span className="h-3 w-20 rounded bg-slate-700" />
                  <span className="rounded-full bg-amber-50 px-2 py-1 text-[8px] font-bold text-amber-700">
                    {t("pending")}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="h-2 w-28 rounded bg-slate-200" />
                  <span className="h-6 w-12 rounded-lg bg-brand" />
                </div>
              </div>
            </>
          )}
          {kind === "orders" && (
            <>
              <div className="flex items-center justify-between">
                <span className="h-3 w-24 rounded bg-slate-700" />
                <span className="h-7 w-20 rounded-lg border border-slate-200 bg-white" />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                <div className="flex items-center justify-between">
                  <span className="h-3 w-16 rounded bg-slate-700" />
                  <span className="rounded-full bg-blue-50 px-2 py-1 text-[8px] font-bold text-blue-700">
                    {t("pending")}
                  </span>
                </div>
                <div className="mt-3 h-2 w-3/4 rounded bg-slate-200" />
                <div className="mt-3 flex gap-1">
                  <span className="h-6 flex-1 rounded-lg bg-brand" />
                  <span className="h-6 w-16 rounded-lg bg-slate-100" />
                </div>
              </div>
            </>
          )}
          {kind === "catalog" && (
            <>
              <div className="flex items-center justify-between">
                <span className="h-3 w-24 rounded bg-slate-700" />
                <span className="h-7 w-16 rounded-lg bg-brand" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-slate-200 bg-white p-2">
                  <span className="block aspect-[4/3] rounded-lg bg-slate-100" />
                  <span className="mt-2 block h-2 w-16 rounded bg-slate-700" />
                  <span className="mt-2 block h-6 w-full rounded-lg border border-slate-200" />
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2">
                  <span className="block aspect-[4/3] rounded-lg bg-slate-100" />
                  <span className="mt-2 block h-2 w-20 rounded bg-slate-700" />
                  <span className="mt-2 block h-6 w-full rounded-lg border border-slate-200" />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      <figcaption className="border-t border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold leading-relaxed text-slate-600">
        {t("adminManualScreenshotCaption")}
      </figcaption>
    </figure>
  );
}

export default function AdminUserManual({ onNavigate }: Props) {
  const { t } = useLanguage();
  const [openTopic, setOpenTopic] = useState<TopicId | null>("overview");

  const topics: Topic[] = [
    {
      id: "overview",
      icon: BarChart3,
      title: t("adminManualOverviewTitle"),
      description: t("adminManualOverviewDesc"),
      steps: [
        t("adminManualOverviewStep1"),
        t("adminManualOverviewStep2"),
        t("adminManualOverviewStep3"),
      ],
      screenshot: "overview",
    },
    {
      id: "buyers",
      icon: Users,
      title: t("adminManualBuyersTitle"),
      description: t("adminManualBuyersDesc"),
      steps: [
        t("adminManualBuyersStep1"),
        t("adminManualBuyersStep2"),
        t("adminManualBuyersStep3"),
      ],
      screenshot: "buyers",
    },
    {
      id: "orders",
      icon: ClipboardList,
      title: t("adminManualOrdersTitle"),
      description: t("adminManualOrdersDesc"),
      steps: [
        t("adminManualOrdersStep1"),
        t("adminManualOrdersStep2"),
        t("adminManualOrdersStep3"),
      ],
      screenshot: "orders",
    },
    {
      id: "catalog",
      icon: Package,
      title: t("adminManualCatalogTitle"),
      description: t("adminManualCatalogDesc"),
      steps: [
        t("adminManualCatalogStep1"),
        t("adminManualCatalogStep2"),
        t("adminManualCatalogStep3"),
      ],
      screenshot: "catalog",
    },
    {
      id: "security",
      icon: ShieldCheck,
      title: t("adminManualSecurityTitle"),
      description: t("adminManualSecurityDesc"),
      steps: [
        t("adminManualSecurityStep1"),
        t("adminManualSecurityStep2"),
        t("adminManualSecurityStep3"),
      ],
      screenshot: "signin",
    },
  ];

  return (
    <div data-testid="admin-user-manual" className="space-y-6">
      <header className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
        <div
          className="absolute -right-14 -top-16 size-48 rounded-full bg-brand-soft/60 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative max-w-3xl">
          <div className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-brand">
            <BookOpen size={16} aria-hidden="true" />
            {t("adminManualKicker")}
          </div>
          <h1 className="font-display text-3xl font-black tracking-tight text-ink sm:text-4xl">
            {t("adminUserManual")}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
            {t("adminManualDescription")}
          </p>
          <div className="mt-6 flex flex-wrap gap-2 text-xs font-bold text-slate-700">
            {[
              t("adminManualQuickStart"),
              t("adminManualSearchAndFilter"),
              t("adminManualReasonAndAudit"),
            ].map((item) => (
              <span
                key={item}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3"
              >
                <CheckCircle2
                  size={14}
                  className="text-emerald-600"
                  aria-hidden="true"
                />
                {item}
              </span>
            ))}
          </div>
        </div>
      </header>

      <section className="grid gap-4 lg:grid-cols-[0.78fr_1.22fr]">
        <div className="rounded-2xl border border-brand/20 bg-brand-soft/45 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-extrabold text-brand-dark">
            <ClipboardCheck size={18} aria-hidden="true" />
            {t("adminManualBeforeYouStart")}
          </div>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            {t("adminManualBeforeYouStartDesc")}
          </p>
          <ul className="mt-4 space-y-3 text-sm text-slate-700">
            {[
              t("adminManualBeforeYouStartItem1"),
              t("adminManualBeforeYouStartItem2"),
              t("adminManualBeforeYouStartItem3"),
            ].map((item) => (
              <li key={item} className="flex gap-2">
                <CheckCircle2
                  size={16}
                  className="mt-0.5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-black text-ink">
                {t("adminManualQuickStartTitle")}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {t("adminManualQuickStartDesc")}
              </p>
            </div>
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-slate-900 text-white">
              <ArrowRight size={19} aria-hidden="true" />
            </span>
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {[
              { number: "01", text: t("adminManualQuickStartStep1") },
              { number: "02", text: t("adminManualQuickStartStep2") },
              { number: "03", text: t("adminManualQuickStartStep3") },
            ].map((step) => (
              <div
                key={step.number}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3"
              >
                <span className="text-xs font-black text-brand">
                  {step.number}
                </span>
                <p className="mt-2 text-xs font-bold leading-5 text-slate-700">
                  {step.text}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="admin-manual-topics">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-brand">
              {t("adminManualVisualGuide")}
            </p>
            <h2
              id="admin-manual-topics"
              className="mt-1 font-display text-2xl font-black text-ink"
            >
              {t("adminManualTopicsTitle")}
            </h2>
          </div>
          <span className="hidden text-xs font-semibold text-slate-500 sm:block">
            {t("adminManualScreenshotLabel")}
          </span>
        </div>
        <div className="space-y-3">
          {topics.map((topic) => {
            const Icon = topic.icon;
            const isOpen = openTopic === topic.id;
            return (
              <article
                key={topic.id}
                className={`overflow-hidden rounded-2xl border bg-white transition-colors ${isOpen ? "border-brand/35 shadow-sm" : "border-slate-200"}`}
              >
                <button
                  type="button"
                  className="flex min-h-16 w-full items-center gap-3 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand px-4 py-3 sm:px-5"
                  aria-expanded={isOpen}
                  onClick={() => setOpenTopic(isOpen ? null : topic.id)}
                >
                  <span
                    className={`grid size-10 shrink-0 place-items-center rounded-xl ${isOpen ? "bg-brand text-white" : "bg-slate-100 text-slate-600"}`}
                  >
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block text-sm font-extrabold text-ink">
                      {topic.title}
                    </strong>
                    <span className="mt-0.5 block text-xs text-slate-600">
                      {topic.description}
                    </span>
                  </span>
                  <span
                    className={`text-xl font-light text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </button>
                {isOpen && (
                  <div className="grid gap-5 border-t border-slate-100 p-4 sm:p-5 lg:grid-cols-[1fr_0.92fr]">
                    <div>
                      <ol className="space-y-4">
                        {topic.steps.map((step, index) => (
                          <li key={step} className="flex gap-3">
                            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-black text-brand-dark">
                              {index + 1}
                            </span>
                            <p className="pt-1 text-sm leading-6 text-slate-700">
                              {step}
                            </p>
                          </li>
                        ))}
                      </ol>
                      <div className="mt-5 flex flex-wrap gap-2">
                        {topic.id !== "security" && (
                          <button
                            type="button"
                            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-brand-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                            onClick={() =>
                              onNavigate(topic.id as ManualDestination)
                            }
                          >
                            {t("adminManualOpenSection")}
                            <ArrowRight size={16} aria-hidden="true" />
                          </button>
                        )}
                        {topic.id === "security" && (
                          <span className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-extrabold text-emerald-800">
                            <ShieldCheck size={16} aria-hidden="true" />
                            {t("adminManualProtectedWorkspace")}
                          </span>
                        )}
                      </div>
                    </div>
                    <ScreenshotPreview
                      kind={topic.screenshot}
                      label={`${topic.title} — ${t("adminManualScreenshotLabel")}`}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <footer className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-black">
              {t("adminManualNeedHelpTitle")}
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-300">
              {t("adminManualNeedHelpDesc")}
            </p>
          </div>
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-extrabold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            onClick={() => onNavigate("overview")}
          >
            {t("adminManualBackToOverview")}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>
  );
}
