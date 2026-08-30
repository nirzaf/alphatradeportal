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
    assert.ok(commands.includes("pnpm run check:phase"));
    assert.ok(commands.includes("pnpm run test:ci"));
  });

  it("selects backend checks and integration for schema changes", () => {
    const commands = commandsFor(["backend/app/migrations/versions/046_example.py"]);
    assert.ok(commands.includes("pnpm run test:backend"));
    assert.ok(commands.includes("pnpm run lint:py"));
    assert.ok(commands.includes("pnpm run typecheck:py"));
    assert.ok(commands.includes("pnpm run test:integration"));
    assert.ok(commands.includes("pnpm run check:phase"));
    assert.ok(commands.includes("pnpm run test:ci"));
  });

  it("treats workflows, Compose, and unknown paths conservatively", () => {
    const workflowCommands = commandsFor([".github/workflows/ci.yml"]);
    assert.ok(workflowCommands.includes("pnpm run check:agent"));
    assert.ok(workflowCommands.includes("pnpm run check:phase"));
    assert.ok(workflowCommands.includes("pnpm run test:ci"));

    const composeCommands = commandsFor(["docker-compose.prod.yml"]);
    assert.ok(composeCommands.includes("pnpm run check:compose"));
    assert.ok(composeCommands.includes("pnpm run build:infra"));
    assert.ok(composeCommands.includes("pnpm run test:ci"));

    assert.equal(isKnownPath("notes/unknown-format.txt"), false);
    const unknownCommands = commandsFor(["notes/unknown-format.txt"]);
    assert.deepEqual(unknownCommands, ["pnpm run check:phase", "pnpm run test:ci"]);
  });
});
