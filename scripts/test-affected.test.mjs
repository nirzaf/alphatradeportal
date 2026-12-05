import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isKnownPath,
  isNavigationAutomationPath,
  isNavigationSensitivePath,
  selectAffectedChecks,
} from "./test-affected.mjs";

const commandsFor = (paths) => [...selectAffectedChecks(paths).keys()];

describe("affected-test selection", () => {
  it("keeps a Buyer-only edit focused", () => {
    const commands = commandsFor(["buyers-frontend/src/App.tsx"]);
    assert.deepEqual(commands, [
      "bun --filter alpha-trade-portal typecheck",
      "bun --filter alpha-trade-portal test",
      "bun run check:navigation",
      "bun run test:navigation:unit",
      "bun run test:e2e:navigation",
    ]);
  });

  it("selects focused Admin checks for an Admin-only edit", () => {
    assert.deepEqual(commandsFor(["admin-frontend/src/App.tsx"]), [
      "bun --filter alpha-trade-admin typecheck",
      "bun --filter alpha-trade-admin test",
      "bun run check:navigation",
      "bun run test:navigation:unit",
      "bun run test:e2e:navigation",
    ]);
  });

  it("[NAV-CI-002] selects navigation gates only for navigation-sensitive paths", () => {
    assert.equal(isNavigationSensitivePath("buyers-frontend/src/App.tsx"), true);
    assert.equal(
      isNavigationSensitivePath("buyers-frontend/src/components/catalog/CatalogView.tsx"),
      true,
    );
    assert.equal(isNavigationSensitivePath("buyers-frontend/src/test/catalog.test.tsx"), false);
    assert.equal(
      isNavigationSensitivePath("admin-frontend/src/components/dashboard/AdminDashboard.tsx"),
      true,
    );
    assert.equal(isNavigationSensitivePath("super-admin-frontend/src/App.tsx"), true);
    assert.equal(
      isNavigationSensitivePath("packages/shared/src/components/common/NotificationMenu.tsx"),
      true,
    );
    assert.equal(isNavigationSensitivePath("packages/shared/src/query/QueryProvider.tsx"), true);
    assert.equal(isNavigationAutomationPath("e2e/navigation-regressions.spec.ts"), true);

    const buyerTestCommands = commandsFor(["buyers-frontend/src/test/catalog.test.tsx"]);
    assert.equal(buyerTestCommands.includes("bun run test:e2e:navigation"), false);

    const navigationCommands = commandsFor(["buyers-frontend/src/App.tsx"]);
    assert.ok(navigationCommands.includes("bun run check:navigation"));
    assert.ok(navigationCommands.includes("bun run test:navigation:unit"));
    assert.ok(navigationCommands.includes("bun run test:e2e:navigation"));
  });

  it("[NAV-CI-002] covers shared, portal, E2E, workflow, and conservative paths", () => {
    const sharedCommands = commandsFor([
      "packages/shared/src/components/common/NotificationMenu.tsx",
    ]);
    assert.ok(sharedCommands.includes("bun run check:navigation"));

    const e2eCommands = commandsFor(["e2e/navigation-regressions.spec.ts"]);
    assert.ok(e2eCommands.includes("bun run test:navigation:tooling"));
    assert.ok(e2eCommands.includes("bun run build:e2e"));

    const workflowCommands = commandsFor([".github/workflows/navigation-stability.yml"]);
    assert.ok(workflowCommands.includes("bun run test:navigation:tooling"));
    assert.ok(workflowCommands.includes("bun run build:e2e"));
    assert.ok(workflowCommands.includes("bun run check:phase"));

    assert.equal(commandsFor(["docs/README.md"]).includes("bun run test:e2e:navigation"), false);
    assert.equal(
      commandsFor(["backend/tests/test_orders.py"]).includes("bun run test:e2e:navigation"),
      false,
    );
    assert.deepEqual(
      commandsFor(["buyers-frontend/src/App.tsx", "admin-frontend/src/App.tsx"]),
      commandsFor(["admin-frontend/src/App.tsx", "buyers-frontend/src/App.tsx"]),
    );
    const duplicateCommands = commandsFor([
      "buyers-frontend/src/App.tsx",
      "packages/shared/src/components/common/NotificationMenu.tsx",
    ]);
    assert.equal(new Set(duplicateCommands).size, duplicateCommands.length);
  });

  it("selects full validation for shared auth, API, and query infrastructure", () => {
    const commands = commandsFor(["packages/shared/src/query/QueryProvider.tsx"]);
    assert.ok(commands.includes("bun --filter @alphatrade/shared typecheck"));
    assert.ok(commands.includes("bun --filter @alphatrade/shared test"));
    assert.ok(commands.includes("bun run check:phase"));
    assert.ok(commands.includes("bun run test:ci"));
  });

  it("selects backend checks and integration for schema changes", () => {
    const commands = commandsFor(["backend/app/migrations/versions/046_example.py"]);
    assert.ok(commands.includes("bun run test:backend"));
    assert.ok(commands.includes("bun run lint:py"));
    assert.ok(commands.includes("bun run typecheck:py"));
    assert.ok(commands.includes("bun run test:integration"));
    assert.ok(commands.includes("bun run check:phase"));
    assert.ok(commands.includes("bun run test:ci"));
  });

  it("treats workflows, Compose, and unknown paths conservatively", () => {
    const workflowCommands = commandsFor([".github/workflows/ci.yml"]);
    assert.ok(workflowCommands.includes("bun run check:agent"));
    assert.ok(workflowCommands.includes("bun run check:phase"));
    assert.ok(workflowCommands.includes("bun run test:ci"));

    const composeCommands = commandsFor(["docker-compose.prod.yml"]);
    assert.ok(composeCommands.includes("bun run check:compose"));
    assert.ok(composeCommands.includes("bun run build:infra"));
    assert.ok(composeCommands.includes("bun run test:ci"));

    assert.equal(isKnownPath("notes/unknown-format.txt"), false);
    const unknownCommands = commandsFor(["notes/unknown-format.txt"]);
    assert.deepEqual(unknownCommands, ["bun run check:phase", "bun run test:ci"]);
  });
});
