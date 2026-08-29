import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isKnownPath, selectAffectedChecks } from "./test-affected.mjs";

const commandsFor = (paths) => [...selectAffectedChecks(paths).keys()];

describe("affected-test selection", () => {
  it("keeps a Buyer-only edit focused", () => {
    const commands = commandsFor(["buyers-frontend/src/App.tsx"]);
    assert.deepEqual(commands, [
      "pnpm --filter alpha-trade-portal run typecheck",
      "pnpm --filter alpha-trade-portal run test",
    ]);
  });

  it("selects focused Admin checks for an Admin-only edit", () => {
    assert.deepEqual(commandsFor(["admin-frontend/src/App.tsx"]), [
      "pnpm --filter alpha-trade-admin run typecheck",
      "pnpm --filter alpha-trade-admin run test",
    ]);
  });

  it("selects full validation for shared auth, API, and query infrastructure", () => {
    const commands = commandsFor(["packages/shared/src/query/QueryProvider.tsx"]);
    assert.ok(commands.includes("pnpm --filter @alphatrade/shared run typecheck"));
    assert.ok(commands.includes("pnpm --filter @alphatrade/shared run test"));
    assert.ok(commands.includes("npm run check:phase"));
    assert.ok(commands.includes("npm run test:ci"));
  });

  it("selects backend checks and integration for schema changes", () => {
    const commands = commandsFor(["backend/app/migrations/versions/046_example.py"]);
    assert.ok(commands.includes("npm run test:backend"));
    assert.ok(commands.includes("npm run lint:py"));
    assert.ok(commands.includes("npm run typecheck:py"));
    assert.ok(commands.includes("npm run test:integration"));
    assert.ok(commands.includes("npm run check:phase"));
    assert.ok(commands.includes("npm run test:ci"));
  });

  it("treats workflows, Compose, and unknown paths conservatively", () => {
    const workflowCommands = commandsFor([".github/workflows/ci.yml"]);
    assert.ok(workflowCommands.includes("npm run check:agent"));
    assert.ok(workflowCommands.includes("npm run check:phase"));
    assert.ok(workflowCommands.includes("npm run test:ci"));

    const composeCommands = commandsFor(["docker-compose.prod.yml"]);
    assert.ok(composeCommands.includes("npm run check:compose"));
    assert.ok(composeCommands.includes("npm run build:infra"));
    assert.ok(composeCommands.includes("npm run test:ci"));

    assert.equal(isKnownPath("notes/unknown-format.txt"), false);
    const unknownCommands = commandsFor(["notes/unknown-format.txt"]);
    assert.deepEqual(unknownCommands, ["npm run check:phase", "npm run test:ci"]);
  });
});
