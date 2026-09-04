import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, it } from "node:test";
import {
  formatDiagnostics,
  listProductionSourceFiles,
  scanNavigationArchitecture,
  scanNavigationSource,
} from "./check-navigation-architecture.mjs";

const temporaryRoots = [];

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), "alphatrade-navigation-architecture-"));
  temporaryRoots.push(root);
  return root;
}

function writeFixture(root, relativePath, source) {
  const filePath = join(root, relativePath);
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, source, "utf8");
}

afterEach(() => {
  while (temporaryRoots.length) rmSync(temporaryRoots.pop(), { recursive: true, force: true });
});

describe("navigation architecture checker", () => {
  it("permits only the pre-React support credential fragment scrub", () => {
    const filePath = "packages/shared/src/auth/support-session.ts";
    const source =
      'window.history.replaceState(null, "", window.location.pathname + window.location.search);';
    assert.equal(scanNavigationSource({ filePath, source }).length, 0);
    const failureMarker = source.replace(
      "window.location.search",
      'window.location.search + "#support=unavailable"',
    );
    assert.equal(scanNavigationSource({ filePath, source: failureMarker }).length, 0);
    assert.equal(
      scanNavigationSource({
        filePath,
        source: failureMarker.replace("#support=unavailable", "#support=secret"),
      }).length,
      1,
    );
    assert.equal(
      scanNavigationSource({ filePath, source: source.replace("replaceState", "pushState") })
        .length,
      1,
    );
    assert.equal(
      scanNavigationSource({ filePath, source: 'window.history.replaceState(null, "", "/admin");' })
        .length,
      1,
    );
    assert.equal(
      scanNavigationSource({ filePath: "buyers-frontend/src/App.tsx", source }).length,
      1,
    );
  });
  it("NAV-ARCH-001 rejects native History calls", () => {
    const diagnostics = scanNavigationSource({
      filePath: "buyers-frontend/src/App.tsx",
      source: "window.history.pushState(null, '', '/'); history.replaceState(null, '', '/');",
    });
    assert.equal(diagnostics.filter(({ ruleId }) => ruleId === "NAV-ARCH-001").length, 2);
  });

  it("NAV-ARCH-002 rejects synthetic PopStateEvent construction and dispatch", () => {
    const diagnostics = scanNavigationSource({
      filePath: "buyers-frontend/src/App.tsx",
      source: "window.dispatchEvent(new PopStateEvent('popstate'));",
    });
    assert.equal(diagnostics.filter(({ ruleId }) => ruleId === "NAV-ARCH-002").length, 1);
  });

  it("NAV-ARCH-003 rejects route fragments and optional notification fallback branches", () => {
    const diagnostics = scanNavigationSource({
      filePath: "packages/shared/src/components/common/NotificationMenu.tsx",
      source: `
        type Props = { onNavigate?: (path: string) => void };
        const route = "section=catalog";
        function navigate(onNavigate?: () => void) { if (onNavigate) onNavigate(); }
      `,
    });
    assert.ok(
      diagnostics.some(
        ({ ruleId, message }) => ruleId === "NAV-ARCH-003" && message.includes("route fragment"),
      ),
    );
    assert.ok(
      diagnostics.some(
        ({ ruleId, message }) => ruleId === "NAV-ARCH-003" && message.includes("fallback"),
      ),
    );
    assert.ok(
      diagnostics.some(
        ({ ruleId, message }) =>
          ruleId === "NAV-ARCH-003" && message.includes("NotificationDestination"),
      ),
    );
  });

  it("NAV-ARCH-004 rejects mirrored state and nonfunctional preserving updates", () => {
    const mirrored = scanNavigationSource({
      filePath: "buyers-frontend/src/components/catalog/CatalogView.tsx",
      source: "const [filters, setFilters] = useState({}); setSearchParams(new URLSearchParams());",
    });
    assert.ok(
      mirrored.some(
        ({ ruleId, message }) => ruleId === "NAV-ARCH-004" && message.includes("filters"),
      ),
    );
    assert.ok(
      mirrored.some(
        ({ ruleId, message }) => ruleId === "NAV-ARCH-004" && message.includes("functional"),
      ),
    );

    const superAdmin = scanNavigationSource({
      filePath: "super-admin-frontend/src/App.tsx",
      source: "function other() { setSearchParams(params, { replace: true }); }",
    });
    assert.ok(superAdmin.some(({ ruleId }) => ruleId === "NAV-ARCH-004"));
  });

  it("NAV-ARCH-005 rejects empty readAdminQuery memo dependencies", () => {
    const diagnostics = scanNavigationSource({
      filePath: "admin-frontend/src/components/dashboard/AdminDashboard.tsx",
      source: "const query = useMemo(() => readAdminQuery(), []);",
    });
    assert.ok(
      diagnostics.some(
        ({ ruleId, message }) =>
          ruleId === "NAV-ARCH-005" && message.includes("empty dependencies"),
      ),
    );
    assert.ok(
      diagnostics.some(
        ({ ruleId, message }) => ruleId === "NAV-ARCH-005" && message.includes("location.search"),
      ),
    );
  });

  it("NAV-ARCH-006 rejects mismatched Admin sidebar preloads", () => {
    const diagnostics = scanNavigationSource({
      filePath: "admin-frontend/src/components/dashboard/AdminDashboard.tsx",
      source: `
        <aside>
          <button onMouseEnter={() => adminSectionPreload.buyers()} onFocus={() => adminSectionPreload.buyers()} onClick={() => setSection("orders")} />
        </aside>
      `,
    });
    assert.equal(diagnostics.filter(({ ruleId }) => ruleId === "NAV-ARCH-006").length, 2);
  });

  it("accepts functional updates, transient state, reactive Admin parsing, typed destinations, and valid preloads", () => {
    const files = [
      [
        "buyers-frontend/src/App.tsx",
        "const [menuOpen, setMenuOpen] = useState(false); setSearchParams((current) => current);",
      ],
      [
        "admin-frontend/src/components/dashboard/AdminDashboard.tsx",
        "const query = useMemo(() => readAdminQuery(new URLSearchParams(location.search)), [location.search]);",
      ],
      [
        "packages/shared/src/components/common/NotificationMenu.tsx",
        "export type NotificationDestination = { kind: 'order'; orderNumber: string }; type Props = { onNavigate: (destination: NotificationDestination) => void };",
      ],
      [
        "super-admin-frontend/src/App.tsx",
        "function commitNavigation(params, replace) { setSearchParams(params, { replace }); }",
      ],
      [
        "admin-frontend/src/components/dashboard/AdminDashboard.tsx",
        `<aside><button onMouseEnter={() => adminSectionPreload["business-content"]()} onFocus={() => adminSectionPreload["business-content"]()} onClick={() => setSection("business-content")} /></aside>`,
      ],
    ];
    for (const [filePath, source] of files) {
      assert.deepEqual(scanNavigationSource({ filePath, source }), [], filePath);
    }
  });

  it("NAV-ARCH-001 accepts native History calls in excluded test files", () => {
    const root = fixtureRoot();
    writeFixture(
      root,
      "buyers-frontend/src/test/history.test.tsx",
      "window.history.pushState(null, '', '/');",
    );
    writeFixture(root, "buyers-frontend/src/App.tsx", "export const app = true;");
    assert.deepEqual(listProductionSourceFiles(root, ["buyers-frontend/src"]), [
      join(root, "buyers-frontend/src/App.tsx"),
    ]);
  });

  it("NAV-ARCH-001 NAV-ARCH-002 reports multiple violations in deterministic order", () => {
    const root = fixtureRoot();
    writeFixture(
      root,
      "super-admin-frontend/src/App.tsx",
      "new PopStateEvent('popstate');\nwindow.history.pushState(null, '', '/');",
    );
    writeFixture(
      root,
      "buyers-frontend/src/App.tsx",
      "window.history.replaceState(null, '', '/');",
    );
    const diagnostics = scanNavigationArchitecture({
      root,
      roots: ["super-admin-frontend/src", "buyers-frontend/src"],
    });
    assert.deepEqual(
      diagnostics.map(({ ruleId, path, line }) => `${ruleId} ${path}:${line}`),
      [
        "NAV-ARCH-001 buyers-frontend/src/App.tsx:1",
        "NAV-ARCH-002 super-admin-frontend/src/App.tsx:1",
        "NAV-ARCH-001 super-admin-frontend/src/App.tsx:2",
      ],
    );
    assert.equal(formatDiagnostics(diagnostics).split("\n").length, 3);
  });

  it("NAV-ARCH-003 accepts semantic notification destinations without route fragments", () => {
    const diagnostics = scanNavigationSource({
      filePath: "packages/shared/src/components/common/NotificationMenu.tsx",
      source: `
        export type NotificationDestination =
          | { kind: "order"; orderNumber: string }
          | { kind: "feedback"; feedbackId: number };
        type Props = { onNavigate: (destination: NotificationDestination) => void };
      `,
    });
    assert.deepEqual(diagnostics, []);
  });
});
