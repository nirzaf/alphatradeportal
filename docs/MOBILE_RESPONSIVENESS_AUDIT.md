# Mobile responsiveness audit

> **Historical snapshot — retained, not current release evidence.** The audit
> date, source commit, browser versions, and host toolchain versions were not
> recorded. The pass counts and environment limitations below therefore apply
> only to the original run. For current ownership and validation policy, use
> the [documentation handbook](README.md), [project README](../README.md), and
> [project feature specification](PROJECT_FEATURES.md). Re-run the current
> Playwright and local release gates before making a release claim.

## Current addendum (2026-09-09)

The current responsive shell contract is owned by
`e2e/mobile-responsive.spec.ts` and `playwright.config.ts`, not by the
historical pass counts below.

- The stateless responsive spec currently checks Buyer, Admin, and Super Admin
  public shells at 12 desktop/tablet widths: 320px, 360px, 375px, 390px,
  412px, 430px, 480px, 768px, 1024px, 1280px, 1440px, and 1920px at a height
  of 844px.
- The Playwright project matrix also includes mobile device projects for iPhone
  SE, Pixel 7, and iPad Mini, gated by `E2E_MOBILE` and filtered by
  browser/device compatibility.
- Stateful E2E journeys still run once against the isolated disposable test
  stack, while the responsive shell specification is repeated across the
  requested desktop and mobile browser profiles.
- Use `pnpm run test:e2e`, `pnpm run test:e2e:navigation`, or `pnpm run test:ci`
  for current release evidence. Do not treat the historical numeric totals in
  this document as the present gate.

## Status

The public responsive shells for the Buyer, Admin, and Super Admin portals
passed the automated overflow and control-bound audit at all required widths.
This record intentionally does not claim that every authenticated production
journey has been browser-verified locally.

## Fixes in this audit

- Admin logout remains available as a 44px mobile control below the `sm`
  breakpoint.
- Buyer cart remove and quantity controls use 44px touch targets.
- Buyer mobile navigation, catalog filters, category actions, favorites,
  product quantity controls, and product-image controls use 44px targets.
- Admin order fulfillment, approval, rejection, status, shipment, and close
  actions use 44px targets in the order detail modal.
- Super Admin mobile navigation locks background scrolling while open.
- `e2e/mobile-responsive.spec.ts` asserts viewport metadata, no horizontal
  overflow, and visible control bounds for all three public shells.

## Original recorded browser and viewport evidence

The responsive suite covers 320px, 360px, 375px, 390px, 412px, 430px, 480px,
768px, and 1024px at a height of 844px, plus the configured iPhone SE, Pixel
7, and iPad Mini profiles.

- Chromium: 108/108 passed, including desktop, iPhone SE, Pixel 7, and iPad
  Mini profiles.
- WebKit: 27/27 passed at all required widths.
- Firefox: 27/27 passed at all required widths.

The suite exercises public/auth-shell states. Authenticated catalog, cart,
dashboard, drawer, and data-table journeys require the isolated Compose test
stack or an approved authenticated browser context.

## Automated validation

Passed:

- Shared Vitest: 30 tests.
- Buyer Vitest/typecheck: 26 tests plus typecheck.
- Admin Vitest: 41 tests.
- Super Admin Vitest: 13 tests.
- Backend unit suite: 186 passed, 30 integration tests deselected.
- Auth-service TypeScript build.
- Buyer production build.
- E2E TypeScript compilation.
- Prettier and `git diff --check`.

The root aggregate build script cannot be invoked verbatim on the current
Windows shell because its `python3` command resolves to the Microsoft Store
alias. The equivalent backend compile and test commands were run with the
installed Python 3.14 executable and passed. Docker is not installed locally,
so the isolated Compose-backed authenticated E2E workflow was not run here.

## Remaining verification and risks

- Run `pnpm run test:e2e` in the repository’s Docker-enabled isolated test
  environment to verify authenticated mobile journeys, drawer focus/scroll
  behavior, cart interactions, and data-heavy screens.
- Repeat the authenticated browser journeys at mobile portrait and landscape
  sizes before treating this as a complete production release gate.
- Authenticated production journeys still require the isolated Compose test
  stack or an approved authenticated browser context; this public-shell audit
  does not replace that gate.

## Authenticated E2E execution recipe

The repository already provides a disposable, deterministic authenticated
stack. On a Docker-enabled test runner, run `pnpm run test:e2e:logs-otp` from
the repository root. The runner
builds `docker-compose.test.yml`, applies migrations, seeds the E2E identities
and catalog data, runs the Playwright journeys, and removes the isolated
volumes afterward. OTP trace retrieval is test-only; it must never be enabled
in production. The local environment used for this audit had no Docker
executable, so this recipe was not executed locally.

The current Playwright configuration runs state-mutating journeys once against
the isolated database and repeats the stateless responsive specification across
the requested desktop and mobile browser profiles. Use `pnpm run test:ci` for
the complete local documentation, build, coverage, integration, and E2E gate.
