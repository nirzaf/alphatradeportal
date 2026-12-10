export const navigationRequirements = [
  {
    id: "NAV-ARCH-001",
    description: "Router-owned production code does not call native History APIs",
    tiers: ["static"],
  },
  {
    id: "NAV-ARCH-002",
    description:
      "Production frontend code does not construct or dispatch synthetic PopStateEvent instances",
    tiers: ["static"],
  },
  {
    id: "NAV-ARCH-003",
    description:
      "NotificationMenu emits typed semantic destinations without portal route fragments",
    tiers: ["static"],
  },
  {
    id: "NAV-ARCH-004",
    description:
      "URL-owner components do not mirror URL state and preserving updates use functional search-parameter setters",
    tiers: ["static"],
  },
  {
    id: "NAV-ARCH-005",
    description: "Admin query parsing remains reactive to the current Router location",
    tiers: ["static"],
  },
  {
    id: "NAV-ARCH-006",
    description: "Every Admin sidebar navigation button preloads the section it opens",
    tiers: ["static", "unit"],
  },
  {
    id: "NAV-NOTIFY-001",
    description: "All supported notification entity types emit exact typed destinations",
    tiers: ["unit"],
  },
  {
    id: "NAV-NOTIFY-002",
    description: "Malformed notification entity IDs do not navigate or throw",
    tiers: ["unit"],
  },
  {
    id: "NAV-NOTIFY-003",
    description: "Read-receipt failure does not block an allowed notification destination",
    tiers: ["unit"],
  },
  {
    id: "NAV-NOTIFY-004",
    description:
      "Actionable notification navigation closes once and non-actionable entities remain safe",
    tiers: ["unit"],
  },
  {
    id: "NAV-DATA-001",
    description:
      "Saved product detail queries normalize IDs, share cache keys, support disabled mode, and return partial success",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-001",
    description: "The Buyer URL and visible Catalog or BuyerDashboard always agree",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-002",
    description:
      "Product open and close preserve unrelated parameters and use the required history semantics",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-003",
    description:
      "Buyer product deep links and Back/Forward keep URL and drawer visibility synchronized",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-004",
    description:
      "Buyer tracking open, close, deep links, and Back/Forward keep buyerOrder and visibility synchronized",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-005",
    description:
      "Buyer section and order search follow browser Back and Forward without stale local state",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-006",
    description:
      "The first catalog request after a deep link uses every linked filter and query value",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-007",
    description:
      "Catalog filter Back and Forward update controls and requests while preserving unrelated parameters",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-BUYER-008",
    description:
      "Concurrent Buyer parent and child query updates preserve all navigable parameters",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-009",
    description: "Persisted favorite IDs are validated and deduplicated without crashing",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-010",
    description:
      "Favorites beyond the first catalog page load by ID and appear in both Buyer views",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-011",
    description:
      "Favorite loading, partial success, failure, empty, and populated states are distinguished correctly",
    tiers: ["unit"],
  },
  {
    id: "NAV-BUYER-012",
    description:
      "Buyer order notifications open exact tracking routes and preserve unrelated parameters",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-ADMIN-001",
    description:
      "Admin page, ID, activity, section, and review-intent query parsing is exhaustively validated",
    tiers: ["unit"],
  },
  {
    id: "NAV-ADMIN-002",
    description:
      "Admin Back and Forward rehydrate section, filters, pagination, and selected resources through Router state",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-ADMIN-003",
    description:
      "Typed Admin notifications open the correct workspace and preserve required query state",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-ADMIN-004",
    description:
      "Admin image-review deep links preserve image and intent, focus the action, and never auto-submit",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-ADMIN-005",
    description:
      "Admin review consumption clears route context and does not inherit stale review state",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-ADMIN-006",
    description:
      "A missing Admin review image fails safely without selecting or approving a substitute",
    tiers: ["unit"],
  },
  {
    id: "NAV-ADMIN-007",
    description:
      "Admin query mutations preserve unrelated parameters and reset only the associated page",
    tiers: ["unit"],
  },
  {
    id: "NAV-ADMIN-008",
    description:
      "Marketing Hub tab, product, revision, language, and history filter state is validated and URL-owned",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-SUPER-001",
    description:
      "Super Admin section, page, filter, and feedback state follows URL Back and Forward",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-SUPER-002",
    description: "Super Admin typed notifications map only to valid workspaces",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-SUPER-003",
    description:
      "Dirty Settings guards notification navigation and retains the complete pending destination",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-SUPER-004",
    description:
      "Cancelling guarded Super Admin navigation preserves Settings, URL, and unsaved form state",
    tiers: ["unit", "e2e"],
  },
  {
    id: "NAV-SUPER-005",
    description: "Super Admin browser-history URLs are not rewritten by stale local state",
    tiers: ["unit"],
  },
  {
    id: "NAV-CI-001",
    description:
      "Root scripts expose deterministic navigation checks, unit coverage, focused E2E coverage, and cross-browser coverage",
    tiers: ["ci"],
  },
  {
    id: "NAV-CI-002",
    description:
      "Navigation-sensitive changes select navigation checks and the focused browser suite",
    tiers: ["ci"],
  },
  {
    id: "NAV-CI-003",
    description: "Pull-request CI contains a mandatory Navigation regression gate",
    tiers: ["ci"],
  },
  {
    id: "NAV-CI-004",
    description: "Blocking Playwright includes every non-quarantined navigation test",
    tiers: ["ci"],
  },
  {
    id: "NAV-CI-005",
    description:
      "Scheduled cross-browser navigation stability runs with flaky failure and artifacts",
    tiers: ["ci"],
  },
];
