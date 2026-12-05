import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
  COMMAND_VOCABULARY_EXEMPTIONS,
  WORKER_LOOP_DOCUMENTATION_TERMS,
  countMarkdownH1,
  isGeneratedAgentRule,
  deriveMailTemplateNames,
  deriveWorkerLoops,
  deriveWorkerServices,
  deriveWorkflowNames,
  expectedWorkerContainerName,
  extractTemplateMatrixNames,
  findBareNpmCommands,
  findOrderDiagramDrift,
  findCompetingHeadClaims,
  findTemplateCountClaims,
  findTrackedCountClaims,
  findUndocumentedWorkerLoops,
  findUnknownScripts,
} from "./documentation-facts.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => readFileSync(resolve(repositoryRoot, relativePath), "utf8");

describe("maintained order lifecycle diagram", () => {
  const diagram = (edges) => `\`\`\`mermaid\nstateDiagram-v2\n${edges.join("\n")}\n\`\`\``;
  const expected = [
    ["submitted", "approved"],
    ["dispatched", "delivered"],
  ];
  it("rejects unsupported cancellation after dispatch", () => {
    assert.deepEqual(
      findOrderDiagramDrift(
        diagram(["submitted --> approved", "dispatched --> delivered", "dispatched --> cancelled"]),
        expected,
      ),
      ["unsupported dispatched -> cancelled"],
    );
  });
  it("reports missing executable edges instead of silently skipping retired artifacts", () => {
    assert.deepEqual(findOrderDiagramDrift(diagram(["submitted --> approved"]), expected), [
      "missing dispatched -> delivered",
    ]);
    assert.deepEqual(findOrderDiagramDrift("no diagram", expected), [
      "missing maintained order state diagram",
    ]);
  });
  it("accepts explicit policy overrides without inventing normal transitions", () => {
    assert.deepEqual(
      findOrderDiagramDrift(
        diagram(["submitted --> approved", "dispatched --> delivered", "rejected --> approved"]),
        [...expected, ["rejected", "approved"]],
      ),
      [],
    );
  });
  it("ignores buyer labels containing the word submitted", () => {
    const buyer = diagram(["Registered --> Pending: business profile submitted"]);
    assert.deepEqual(
      findOrderDiagramDrift(
        buyer + "\n" + diagram(["submitted --> approved", "dispatched --> delivered"]),
        expected,
      ),
      [],
    );
  });
});

describe("derived documentation facts", () => {
  it("derives every supervised worker loop from the composition root", () => {
    const loops = deriveWorkerLoops(read("backend/app/worker.py"));
    assert.ok(loops.length >= 11, `expected at least 11 loops, found ${loops.length}`);
    for (const required of [
      "outbox",
      "campaign_fanout",
      "image_variants",
      "mail_transaction_cleanup",
      "catalog_analytics_cleanup",
      "feedback_artifact_cleanup",
    ]) {
      assert.ok(loops.includes(required), `missing loop ${required}`);
    }
  });

  it("maps every derived worker loop to accepted documentation wording", () => {
    const loops = deriveWorkerLoops(read("backend/app/worker.py"));
    const unmapped = loops.filter((loop) => !WORKER_LOOP_DOCUMENTATION_TERMS[loop]);
    assert.deepEqual(unmapped, []);
  });

  it("derives the mail template catalog from the auth service", () => {
    const names = deriveMailTemplateNames(read("auth-service/src/templates.ts"));
    assert.ok(names.length >= 20, `expected a real catalog, found ${names.length}`);
    assert.ok(names.includes("verify-email"));
    assert.equal(new Set(names).size, names.length, "template names must be unique");
  });

  it("derives production worker services and their container names", () => {
    const services = deriveWorkerServices(read("docker-compose.prod.yml"));
    assert.deepEqual(services, ["worker", "worker-media", "worker-maintenance"]);
    assert.deepEqual(services.map(expectedWorkerContainerName), [
      "ckc-worker-1",
      "ckc-worker-media-1",
      "ckc-worker-maintenance-1",
    ]);
    assert.deepEqual(deriveWorkerServices("  worker-image-variants:\n"), ["worker-image-variants"]);
  });

  it("derives workflow display names from their manifests", () => {
    assert.deepEqual(deriveWorkflowNames(["name: Navigation Stability\n\non:\n  schedule: []\n"]), [
      "Navigation Stability",
    ]);
    assert.deepEqual(deriveWorkflowNames(["on:\n  push: {}\n"]), [""]);
  });

  it("requires the email data-field matrix to be present and populated", () => {
    assert.equal(extractTemplateMatrixNames("# Email templates\n"), null);
    assert.deepEqual(extractTemplateMatrixNames("## 3. Data Fields\n## 4. Delivery\n"), []);
    assert.deepEqual(
      extractTemplateMatrixNames(
        "## 3. Data Fields\n| Name |\n| `verify-email` |\n## 4. Delivery\n",
      ),
      ["verify-email"],
    );
  });
});

describe("command vocabulary drift", () => {
  it("rejects a bare npm invocation", () => {
    assert.deepEqual(findBareNpmCommands("Run npm run build first.\n"), [1]);
    assert.deepEqual(findBareNpmCommands("then npm start\n"), [1]);
    assert.deepEqual(findBareNpmCommands("npm update\nnpm uninstall package\n"), [1, 2]);
  });

  it("accepts the bun form and substring matches inside pnpm", () => {
    assert.deepEqual(findBareNpmCommands("Run bun run build and bun start.\n"), []);
    assert.deepEqual(findBareNpmCommands("Run pnpm run build and pnpm start.\n"), []);
  });

  it("keeps an explicit prohibition that names npm", () => {
    const line = "The E2E runtime command must never run `npm install` or install pnpm again.\n";
    assert.deepEqual(findBareNpmCommands(line), []);
  });

  it("exempts only the dated automation baselines", () => {
    assert.deepEqual([...COMMAND_VOCABULARY_EXEMPTIONS].sort(), [
      "docs/testing/TEST_AUTOMATION_GAP_PLAN.md",
      "docs/testing/TEST_AUTOMATION_PHASE0_PRECHANGE.md",
    ]);
  });

  it("rejects a documented script that no manifest declares", () => {
    const known = new Map([
      ["root", new Set(["check:docs", "test:ci"])],
      ["alpha-trade-auth-service", new Set(["auth:migrate"])],
    ]);
    const findings = findUnknownScripts(
      "Run `bun run check:docs` then `bun run test:documents`.\n",
      known,
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].script, "test:documents");
    assert.equal(findings[0].line, 1);
    assert.equal(findings[0].scope, "root");
  });

  it("checks filtered commands against the selected workspace", () => {
    const known = new Map([
      ["root", new Set(["check:docs"])],
      ["alpha-trade-auth-service", new Set(["auth:migrate"])],
    ]);
    assert.deepEqual(
      findUnknownScripts("bun --filter alpha-trade-auth-service auth:migrate\n", known),
      [],
    );
    const findings = findUnknownScripts("bun run auth:migrate\n", known);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].scope, "root");
  });
});

describe("mail template count drift", () => {
  it("rejects every stale count phrasing", () => {
    const stale = [
      "## 2. Full Catalog of Email Templates (21 Templates)",
      "All 22 email templates share a responsive shell.",
      "Transactional mail uses 20 branded English templates.",
      "locale-aware outbox payloads, and all 21 auth-service mail templates",
      "22 professional mail definitions, shared official branding",
      "All 23 email templates share a responsive shell.",
    ];
    for (const line of stale) {
      assert.ok(
        findTemplateCountClaims(`${line}\n`, 25).length >= 1,
        `expected a finding for: ${line}`,
      );
    }
  });

  it("accepts the derived count in every phrasing", () => {
    const current = [
      "## 2. Full Catalog of Email Templates (25 Templates)",
      "All 25 email templates share a responsive shell.",
      "Transactional mail uses 25 branded templates.",
      "all 25 auth-service mail templates",
      "25 trilingual (en/si/ta) mail definitions",
    ];
    for (const line of current) {
      assert.deepEqual(findTemplateCountClaims(`${line}\n`, 25), [], `false positive: ${line}`);
    }
  });

  it("ignores unrelated numbers near the word templates", () => {
    assert.deepEqual(findTemplateCountClaims("Retry up to 5 attempts for 3 recipients.\n", 25), []);
  });
});

describe("migration head drift", () => {
  const head = "045_image_queue_hardening";

  it("rejects an older revision described as the current head", () => {
    const stale =
      "Migration 033 owns the catalog category replacement; migration 034 is the current\nderived head for privacy-safe buyer catalog analytics.\n";
    const findings = findCompetingHeadClaims(stale, head);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].revision, "034");
  });

  it("rejects a stale explicit migration-head banner even when the current head appears elsewhere", () => {
    const stale = `> **Backend migration head:** \`034_old\`\n\nCurrent schema: \`${head}\`.\n`;
    assert.deepEqual(findCompetingHeadClaims(stale, head), [{ line: 1, revision: "034_old" }]);
    assert.deepEqual(
      findCompetingHeadClaims("> **Backend migration head:** `045_other_revision`\n", head),
      [{ line: 1, revision: "045_other_revision" }],
    );
  });

  it("accepts the derived head and historical revisions not called current", () => {
    assert.deepEqual(
      findCompetingHeadClaims(`> **Backend migration head:** \`${head}\`\n`, head),
      [],
    );
    assert.deepEqual(findCompetingHeadClaims("The current Alembic head is `034_old`.\n", head), [
      { line: 1, revision: "034" },
    ]);
    assert.deepEqual(
      findCompetingHeadClaims(
        `The current Alembic head is \`${head}\`. Migration 031 adds the mail ledger; migration 032 adds indexes.\n`,
        head,
      ),
      [],
    );
  });
});

describe("tracked file count drift", () => {
  it("rejects a stale hard-coded count and accepts the real one", () => {
    assert.equal(findTrackedCountClaims("43 tracked Markdown files validated.\n", 44).length, 1);
    assert.deepEqual(findTrackedCountClaims("44 tracked Markdown files validated.\n", 44), []);
  });
});

describe("worker loop documentation coverage", () => {
  it("reports a loop that no accepted term names", () => {
    const { undocumented } = findUndocumentedWorkerLoops(
      ["outbox", "image_variants"],
      "the email and SMS outbox flush loop",
    );
    assert.deepEqual(undocumented, ["image_variants"]);
  });

  it("reports a loop that has no term mapping at all", () => {
    const { unmapped } = findUndocumentedWorkerLoops(["brand_new_loop"], "brand new loop");
    assert.deepEqual(unmapped, ["brand_new_loop"]);
  });

  it("accepts coverage split across the architecture and reliability documents", () => {
    const { undocumented, unmapped } = findUndocumentedWorkerLoops(
      ["mail_transaction_cleanup", "invoice_cleanup"],
      "bounded mail-transaction-retention cleanup",
      "archived invoice-object-cleanup",
    );
    assert.deepEqual(undocumented, []);
    assert.deepEqual(unmapped, []);
  });
});

describe("documentation gate", () => {
  it("passes against the current checkout", () => {
    const output = execFileSync(process.execPath, ["scripts/check-docs.mjs"], {
      cwd: repositoryRoot,
      encoding: "utf8",
    });
    assert.match(output, /Documentation checks passed: \d+ tracked Markdown files/);
  });
});

describe("generated rule documentation", () => {
  it("recognizes ATX and Setext level-one headings outside code fences", () => {
    assert.equal(countMarkdownH1("# Heading\n\n## Subheading"), 1);
    assert.equal(countMarkdownH1("Generated heading\n=================\n\nScope\n-----"), 1);
    assert.equal(countMarkdownH1("# Heading\n```markdown\n# Example\nExample\n=======\n```"), 1);
    assert.equal(countMarkdownH1("~~~\nExample\n=======\n~~~\n# Actual heading"), 1);
    assert.equal(countMarkdownH1("\n======\n"), 0);
  });
  it("limits host-path treatment to the four externally generated rules", () => {
    for (const directory of [".claude", ".codex"]) {
      for (const name of ["AGENT_COLLABORATION", "REPOSITORY_GOVERNANCE"])
        assert.equal(isGeneratedAgentRule(`${directory}/rules/${name}.md`), true);
    }
    for (const path of [
      "AGENTS.md",
      "docs/API.md",
      ".codex/skills/example/SKILL.md",
      ".codex/rules/other.md",
      ".cursor/rules/REPOSITORY_GOVERNANCE.md",
    ])
      assert.equal(isGeneratedAgentRule(path), false);
  });
});
