# Mobile responsiveness audit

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
- Super Admin mobile navigation locks background scrolling while open.
- `e2e/mobile-responsive.spec.ts` asserts viewport metadata, no horizontal
  overflow, and visible control bounds for all three public shells.

## Browser and viewport evidence

The responsive suite covers 320px, 360px, 375px, 390px, 412px, 430px, 480px,
768px, and 1024px at a height of 844px.

- Chromium: 27/27 passed.
- WebKit: 27/27 passed.
- Firefox: 53/54 passed in the full run; the only failure was a browser-context
  cleanup protocol error after the first case. The failed 320px case was then
  rerun independently and passed.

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

- Run `npm run test:e2e` in the repository’s Docker-enabled isolated test
  environment to verify authenticated mobile journeys, drawer focus/scroll
  behavior, cart interactions, and data-heavy screens.
- Repeat the authenticated browser journeys at mobile portrait and landscape
  sizes before treating this as a complete production release gate.
- Existing uncommitted worktree changes and the one-commit divergence from
  `origin/main` were preserved; this audit did not pull, commit, push, or
  deploy them.
