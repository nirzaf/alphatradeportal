import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { navigationRequirements } from "./navigation-requirements.mjs";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const evidenceFilesByTier = Object.freeze({
  static: ["scripts/check-navigation-architecture.test.mjs"],
  unit: [
    "packages/shared/test/NotificationMenu.test.tsx",
    "packages/shared/test/notification-destinations.test.ts",
    "packages/shared/test/useCatalogData.test.tsx",
    "buyers-frontend/src/test/App.test.tsx",
    "buyers-frontend/src/test/catalog.test.tsx",
    "buyers-frontend/src/test/ui-coverage.test.tsx",
    "buyers-frontend/src/test/navigation-regressions.test.tsx",
    "admin-frontend/src/test/App.test.tsx",
    "admin-frontend/src/test/AdminDashboard.query.test.ts",
    "admin-frontend/src/test/ProductDetailModal.test.tsx",
    "admin-frontend/src/test/ui-coverage.test.tsx",
    "admin-frontend/src/test/navigation-regressions.test.tsx",
    "super-admin-frontend/src/test/App.test.tsx",
    "super-admin-frontend/src/test/navigation-regressions.test.tsx",
  ],
  e2e: ["e2e/navigation-regressions.spec.ts"],
  ci: ["scripts/navigation-automation.test.mjs", "scripts/test-affected.test.mjs"],
});

const validTiers = new Set(["static", "unit", "e2e", "ci"]);
const navigationIdPattern = /\bNAV-[A-Z0-9]+-\d{3}\b/g;

function scriptKindFor(filePath) {
  if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (filePath.endsWith(".ts")) return ts.ScriptKind.TS;
  if (filePath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function testRunnerName(expression) {
  if (ts.isIdentifier(expression) && (expression.text === "it" || expression.text === "test")) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    if (expression.name.text === "each" || expression.name.text === "concurrent") {
      return testRunnerName(expression.expression);
    }
  }
  if (ts.isCallExpression(expression)) return testRunnerName(expression.expression);
  return null;
}

function staticTitleText(node) {
  if (!node) return "";
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return `${node.head.text}${node.templateSpans.map((span) => span.literal.text).join("")}`;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return `${staticTitleText(node.left)}${staticTitleText(node.right)}`;
  }
  return "";
}

export function extractExecutableTestIds(source, filePath = "fixture.ts") {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(filePath),
  );
  const ids = new Set();
  const occurrences = [];

  function visit(node) {
    if (ts.isCallExpression(node) && testRunnerName(node.expression)) {
      const title = staticTitleText(node.arguments[0]);
      for (const match of title.matchAll(navigationIdPattern)) {
        const id = match[0];
        ids.add(id);
        const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        occurrences.push({ id, line: position.line + 1, column: position.character + 1 });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return { ids, occurrences };
}

function evidenceForFiles(root, files, knownIds) {
  const evidence = new Map();
  const unknown = [];
  for (const file of [...files].sort()) {
    const absolutePath = resolve(root, file);
    const source = readFileSync(absolutePath, "utf8");
    const extracted = extractExecutableTestIds(source, absolutePath);
    evidence.set(file, extracted);
    for (const occurrence of extracted.occurrences) {
      if (!knownIds.has(occurrence.id)) {
        unknown.push({ file, ...occurrence });
      }
    }
  }
  return { evidence, unknown };
}

export function validateNavigationRequirements({
  root = repositoryRoot,
  requirements = navigationRequirements,
  evidence = evidenceFilesByTier,
} = {}) {
  const errors = [];
  const ids = new Set();
  const validRequirements = [];

  for (const requirement of requirements) {
    if (!requirement || typeof requirement !== "object") {
      errors.push("manifest contains a non-object requirement");
      continue;
    }
    if (typeof requirement.id !== "string" || !requirement.id) {
      errors.push("manifest contains a requirement with an empty ID");
    } else if (ids.has(requirement.id)) {
      errors.push(`duplicate requirement ID: ${requirement.id}`);
    } else {
      ids.add(requirement.id);
    }
    if (typeof requirement.description !== "string" || !requirement.description.trim()) {
      errors.push(`empty description: ${requirement.id ?? "<unknown>"}`);
    }
    if (!Array.isArray(requirement.tiers) || requirement.tiers.length === 0) {
      errors.push(`missing tiers: ${requirement.id ?? "<unknown>"}`);
    } else {
      for (const tier of requirement.tiers) {
        if (!validTiers.has(tier)) {
          errors.push(`unsupported tier ${String(tier)} for ${requirement.id ?? "<unknown>"}`);
        }
      }
    }
    validRequirements.push(requirement);
  }

  const evidenceByTier = new Map();
  const knownIds = new Set(validRequirements.map((requirement) => requirement.id));
  for (const tier of ["static", "unit", "e2e", "ci"]) {
    const files = evidence[tier] ?? [];
    try {
      const result = evidenceForFiles(root, files, knownIds);
      evidenceByTier.set(tier, result.evidence);
      for (const unknown of result.unknown) {
        errors.push(`unknown navigation ID ${unknown.id} in ${unknown.file}:${unknown.line}`);
      }
    } catch (error) {
      errors.push(`unable to read ${tier} evidence: ${error.message}`);
      evidenceByTier.set(tier, new Map());
    }
  }

  const matrix = [];
  for (const requirement of validRequirements) {
    for (const tier of requirement.tiers ?? []) {
      const files = [];
      for (const [file, extracted] of evidenceByTier.get(tier) ?? []) {
        if (extracted.ids.has(requirement.id)) files.push(file);
      }
      files.sort();
      if (files.length === 0) {
        errors.push(`missing ${tier} evidence for ${requirement.id}`);
      }
      matrix.push({
        id: requirement.id,
        description: requirement.description,
        tier,
        files,
      });
    }
  }

  return { ok: errors.length === 0, errors, matrix };
}

export function formatRequirementMatrix(matrix) {
  return matrix
    .map(
      (entry) =>
        `${entry.id} | ${entry.tier} | ${entry.description} | ${entry.files.join(", ") || "MISSING"}`,
    )
    .join("\n");
}

export function main() {
  const result = validateNavigationRequirements();
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`ERROR ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(formatRequirementMatrix(result.matrix));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
