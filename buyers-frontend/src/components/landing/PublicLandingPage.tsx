import { Link, useLocation } from "react-router-dom";
import {
  ArrowRight,
  BellRing,
  ClipboardCheck,
  PackageSearch,
  Search,
  ShieldCheck,
  ShoppingCart,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";

type ContentCard = {
  icon: LucideIcon;
  title: string;
  description: string;
};

function ContentCardView({ icon: Icon, title, description }: ContentCard) {
  return (
    <article className="min-w-0 rounded-2xl border border-border bg-white p-5 shadow-[0_10px_30px_rgba(20,23,28,.04)]">
      <div className="mb-4 grid size-11 place-items-center rounded-xl bg-brand-soft text-brand-dark">
        <Icon aria-hidden="true" className="size-5" />
      </div>
      <h3 className="m-0 font-display text-lg font-extrabold tracking-[-0.02em] text-ink text-balance">
        {title}
      </h3>
      <p className="mb-0 mt-2 text-sm leading-6 text-ink-muted">{description}</p>
    </article>
  );
}

export default function PublicLandingPage() {
  const { t } = useLanguage();
  const location = useLocation();
  const authDestination = (mode: "login" | "register") => {
    const params = new URLSearchParams(location.search);
    params.set("auth", mode);
    return `/?${params.toString()}`;
  };

  const objectives: ContentCard[] = [
    {
      icon: Search,
      title: t("landingObjectiveCatalogTitle"),
      description: t("landingObjectiveCatalogDesc"),
    },
    {
      icon: ShoppingCart,
      title: t("landingObjectiveOrdersTitle"),
      description: t("landingObjectiveOrdersDesc"),
    },
    {
      icon: BellRing,
      title: t("landingObjectiveAccountTitle"),
      description: t("landingObjectiveAccountDesc"),
    },
  ];

  const features: ContentCard[] = [
    {
      icon: PackageSearch,
      title: t("landingFeatureCatalogTitle"),
      description: t("landingFeatureCatalogDesc"),
    },
    {
      icon: ClipboardCheck,
      title: t("landingFeatureOrdersTitle"),
      description: t("landingFeatureOrdersDesc"),
    },
    {
      icon: UserRound,
      title: t("landingFeatureAccountTitle"),
      description: t("landingFeatureAccountDesc"),
    },
    {
      icon: BellRing,
      title: t("landingFeatureSupportTitle"),
      description: t("landingFeatureSupportDesc"),
    },
  ];

  const steps = [
    { number: "01", title: t("landingStepAccessTitle"), description: t("landingStepAccessDesc") },
    { number: "02", title: t("landingStepVerifyTitle"), description: t("landingStepVerifyDesc") },
    { number: "03", title: t("landingStepOrderTitle"), description: t("landingStepOrderDesc") },
  ];

  return (
    <div className="min-h-dvh overflow-x-hidden bg-[#f7f9fc] text-ink">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-white px-4 py-3 text-sm font-bold text-ink shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {t("skipToContent")}
      </a>

      <header className="border-b border-border/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex min-h-16 w-[min(1180px,calc(100%-32px))] items-center justify-between gap-5">
          <a
            href="/"
            className="flex min-w-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            aria-label={t("brandName")}
          >
            <BrandLogo className="h-11 w-auto" />
          </a>
          <nav aria-label={t("portalNavigation")} className="hidden items-center gap-6 md:flex">
            <a
              href="#purpose"
              className="rounded-md text-sm font-bold text-ink-muted transition-colors hover:text-brand-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("landingNavPurpose")}
            </a>
            <a
              href="#objectives"
              className="rounded-md text-sm font-bold text-ink-muted transition-colors hover:text-brand-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("landingNavObjectives")}
            </a>
            <a
              href="#features"
              className="rounded-md text-sm font-bold text-ink-muted transition-colors hover:text-brand-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("landingNavFeatures")}
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher />
            <Link
              to={authDestination("login")}
              className="hidden rounded-xl px-3 py-2 text-sm font-extrabold text-ink transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft sm:inline-flex"
            >
              {t("signInToPortal")}
            </Link>
            <Link
              to={authDestination("register")}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand px-4 py-2 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(237,28,36,.18)] transition hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("createBuyerAccount")}
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="relative isolate overflow-hidden bg-[linear-gradient(135deg,#15181d_0%,#3d1116_58%,#99141d_100%)] text-white">
          <div className="pointer-events-none absolute -right-40 -top-44 size-[520px] rounded-full border border-white/10" />
          <div className="pointer-events-none absolute -bottom-52 -left-32 size-[400px] rounded-full border border-white/10" />
          <div className="mx-auto grid w-[min(1180px,calc(100%-32px))] gap-10 py-20 sm:py-28 lg:grid-cols-[minmax(0,1.15fr)_minmax(280px,.85fr)] lg:items-center lg:gap-20">
            <div className="relative z-10 min-w-0">
              <p className="mb-5 text-xs font-extrabold tracking-[0.18em] text-brand-soft">
                {t("landingEyebrow")}
              </p>
              <h1 className="m-0 max-w-3xl font-display text-[clamp(2.5rem,6vw,5.4rem)] font-extrabold leading-[.98] tracking-[-0.055em] text-balance">
                {t("landingHeroTitle")}
              </h1>
              <p className="mt-7 max-w-2xl text-base leading-7 text-white/75 sm:text-lg sm:leading-8">
                {t("landingHeroBody")}
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Link
                  to={authDestination("register")}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-brand-dark transition hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40"
                >
                  {t("createBuyerAccount")}
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Link>
                <Link
                  to={authDestination("login")}
                  className="inline-flex min-h-12 items-center justify-center rounded-xl border border-white/30 px-5 py-3 text-sm font-extrabold text-white transition hover:border-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40"
                >
                  {t("signInToPortal")}
                </Link>
              </div>
              <p className="mb-0 mt-4 max-w-xl text-sm leading-6 text-white/60">
                {t("landingCtaHint")}
              </p>
            </div>
            <div className="relative z-10 rounded-3xl border border-white/15 bg-white/[.08] p-6 shadow-2xl backdrop-blur sm:p-8">
              <ShieldCheck aria-hidden="true" className="size-9 text-brand-soft" />
              <p className="mb-0 mt-6 font-display text-2xl font-extrabold leading-tight text-balance">
                {t("landingSecurityTitle")}
              </p>
              <p className="mb-0 mt-3 text-sm leading-6 text-white/70">
                {t("landingSecurityDesc")}
              </p>
            </div>
          </div>
        </section>

        <section id="purpose" aria-labelledby="purpose-title" className="scroll-mt-24 bg-white">
          <div className="mx-auto w-[min(980px,calc(100%-32px))] py-16 text-center sm:py-20">
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.16em] text-brand-dark">
              {t("landingEyebrow")}
            </p>
            <h2
              id="purpose-title"
              className="m-0 font-display text-3xl font-extrabold tracking-[-0.04em] text-balance sm:text-4xl"
            >
              {t("landingPurposeTitle")}
            </h2>
            <p className="mx-auto mb-0 mt-5 max-w-3xl text-base leading-8 text-ink-muted sm:text-lg">
              {t("landingPurposeBody")}
            </p>
          </div>
        </section>

        <section id="objectives" aria-labelledby="objectives-title" className="scroll-mt-24">
          <div className="mx-auto w-[min(1180px,calc(100%-32px))] py-16 sm:py-20">
            <div className="mb-8 max-w-2xl">
              <h2
                id="objectives-title"
                className="m-0 font-display text-3xl font-extrabold tracking-[-0.04em] text-balance sm:text-4xl"
              >
                {t("landingObjectivesTitle")}
              </h2>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {objectives.map((card) => (
                <ContentCardView key={card.title} {...card} />
              ))}
            </div>
          </div>
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-24 bg-white">
          <div className="mx-auto w-[min(1180px,calc(100%-32px))] py-16 sm:py-20">
            <div className="mb-8 max-w-2xl">
              <h2
                id="features-title"
                className="m-0 font-display text-3xl font-extrabold tracking-[-0.04em] text-balance sm:text-4xl"
              >
                {t("landingFeaturesTitle")}
              </h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((card) => (
                <ContentCardView key={card.title} {...card} />
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="how-it-works-title" className="scroll-mt-24">
          <div className="mx-auto w-[min(1180px,calc(100%-32px))] py-16 sm:py-20">
            <h2
              id="how-it-works-title"
              className="m-0 font-display text-3xl font-extrabold tracking-[-0.04em] text-balance sm:text-4xl"
            >
              {t("landingHowItWorksTitle")}
            </h2>
            <div className="mt-9 grid gap-4 md:grid-cols-3">
              {steps.map((step) => (
                <article key={step.number} className="min-w-0 border-t-2 border-brand pt-5">
                  <span className="font-display text-sm font-extrabold tracking-widest text-brand-dark">
                    {step.number}
                  </span>
                  <h3 className="mb-0 mt-4 font-display text-xl font-extrabold tracking-[-0.02em] text-ink text-balance">
                    {step.title}
                  </h3>
                  <p className="mb-0 mt-2 text-sm leading-6 text-ink-muted">{step.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-brand-dark text-white">
          <div className="mx-auto flex w-[min(1180px,calc(100%-32px))] flex-col gap-6 py-12 sm:flex-row sm:items-center sm:justify-between sm:py-14">
            <div className="min-w-0">
              <h2 className="m-0 font-display text-2xl font-extrabold tracking-[-0.03em] text-balance sm:text-3xl">
                {t("landingSecurityTitle")}
              </h2>
              <p className="mb-0 mt-3 max-w-2xl text-sm leading-6 text-white/70">
                {t("landingSecurityDesc")}
              </p>
            </div>
            <Link
              to={authDestination("register")}
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-brand-dark transition hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40"
            >
              {t("createBuyerAccount")}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="bg-[#111318] text-white safe-area-bottom">
        <div className="mx-auto flex w-[min(1180px,calc(100%-32px))] flex-col gap-3 py-8 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <BrandLogo variant="white" className="h-9 w-auto" />
            <span className="text-xs font-bold text-white/60">{t("wholesaleMarketplace")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href="/privacy-policy/"
              className="inline-flex min-h-11 items-center rounded-md text-sm font-bold text-white/70 transition hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("privacyPolicy")}
            </a>
            <a
              href="/terms/"
              className="inline-flex min-h-11 items-center rounded-md text-sm font-bold text-white/70 transition hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("termsOfService")}
            </a>
            <a
              href="/data-deletion/"
              className="inline-flex min-h-11 items-center rounded-md text-sm font-bold text-white/70 transition hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("dataDeletion")}
            </a>
            <Link
              to={authDestination("login")}
              className="inline-flex min-h-11 w-fit items-center rounded-md text-sm font-bold text-white/70 transition hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-soft"
            >
              {t("signInToPortal")}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
