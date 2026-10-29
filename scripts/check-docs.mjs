#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function gitLines(...args) {
  return execFileSync("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);
}

function lineNumberAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

function normalizeMarkdownTarget(rawTarget) {
  const unwrapped = rawTarget.trim().replace(/^<|>$/g, "");
  const withoutTitle = unwrapped.replace(/\s+["'][^"']*["']\s*$/, "");
  return withoutTitle.split("#", 1)[0];
}

const markdownFiles = gitLines("ls-files", "--cached", "--", "*.md").sort();
const presentMarkdownFiles = markdownFiles.filter((relativePath) =>
  existsSync(resolve(repositoryRoot, relativePath)),
);
const failures = [];
const warnings = [];

if (!markdownFiles.includes("docs/README.md")) {
  failures.push("docs/README.md is missing from the tracked documentation set");
}

const documentationIndexPath = resolve(repositoryRoot, "docs/README.md");
const documentationIndex = existsSync(documentationIndexPath)
  ? readFileSync(documentationIndexPath, "utf8")
  : "";

for (const relativePath of presentMarkdownFiles) {
  const absolutePath = resolve(repositoryRoot, relativePath);
  const markdown = readFileSync(absolutePath, "utf8");
  const h1Count = countMarkdownH1(markdown);

  if (h1Count !== 1) {
    failures.push(`${relativePath}: expected exactly one level-one heading, found ${h1Count}`);
  }
  const invalidTrailingWhitespace = markdown.split("\n").findIndex((line) => {
    const trailing = line.match(/[ \t]+$/)?.[0] ?? "";
    return trailing.length > 0 && trailing !== "  ";
  });
  if (invalidTrailingWhitespace !== -1) {
    failures.push(
      `${relativePath}:${invalidTrailingWhitespace + 1}: contains invalid trailing whitespace`,
    );
  }
  if (/file:\/\//i.test(markdown)) {
    failures.push(`${relativePath}: file:// links are not portable`);
  }
  if (!isGeneratedAgentRule(relativePath) && /\/Users\/[A-Za-z0-9._-]+\//.test(markdown)) {
    failures.push(`${relativePath}: contains a machine-specific /Users path`);
  }

  for (const match of markdown.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const rawTarget = match[1];
    if (/^(?:https?:|mailto:|#)/i.test(rawTarget.trim())) continue;

    const target = normalizeMarkdownTarget(rawTarget);
    if (!target) continue;

    const resolvedTarget = resolve(dirname(absolutePath), decodeURIComponent(target));
    if (!existsSync(resolvedTarget)) {
      failures.push(
        `${relativePath}:${lineNumberAt(markdown, match.index)}: broken relative link ${rawTarget}`,
      );
    }
  }

  if (relativePath !== "docs/README.md") {
    const indexTarget = relativePath.startsWith("docs/")
      ? `./${relativePath.slice("docs/".length)}`
      : `../${relativePath}`;
    if (!documentationIndex.includes(`](${indexTarget})`)) {
      failures.push(`${relativePath}: missing from docs/README.md`);
    }
  }
}

const pythonCommand = process.platform === "win32" ? "py" : "python3";
const pythonArguments =
  process.platform === "win32"
    ? ["-3", "scripts/migration_head.py"]
    : ["scripts/migration_head.py"];
const migrationHead = execFileSync(pythonCommand, pythonArguments, {
  cwd: repositoryRoot,
  encoding: "utf8",
}).trim();

const headOwnedDocuments = [
  "AGENTS.md",
  "README.md",
  "docs/DEPLOYMENT.md",
  "docs/PRODUCTION_DEPLOYMENT.md",
  "docs/PROJECT_FEATURES.md",
  "docs/RELIABILITY.md",
  "docs/architecture/ARCHITECTURE_UNDERSTANDING.md",
  "docs/architecture/LIVING_ARCHITECTURE_CHECKS.md",
  "docs/architecture/SYSTEM_MODEL_EVIDENCE.md",
];

for (const relativePath of headOwnedDocuments) {
  const markdown = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
  if (!markdown.includes(`\`${migrationHead}\``)) {
    failures.push(`${relativePath}: does not name current migration head ${migrationHead}`);
  }
}

const currentInvariantDocuments = [
  ...headOwnedDocuments,
  "docs/API.md",
  "docs/BUSINESS_LIFECYCLES.md",
  "docs/DEBUGGING.md",
  "docs/EDGE_CASE_ANALYSIS_AND_HANDLING.md",
];
for (const relativePath of currentInvariantDocuments) {
  const markdown = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
  if (/reservation[-_ ]reconciliation|INVENTORY_RESERVATION_STATE_UNKNOWN/i.test(markdown)) {
    failures.push(
      `${relativePath}: current documentation still describes removed reservation reconciliation compatibility`,
    );
  }
  if (
    /inventory_reservation_active[\s\S]{0,100}(?:nullable|IS\s+NULL)|(?:nullable|IS\s+NULL)[\s\S]{0,100}inventory_reservation_active/i.test(
      markdown,
    )
  ) {
    failures.push(
      `${relativePath}: current documentation describes nullable inventory reservation ownership`,
    );
  }
}
const currentFeatures = readFileSync(resolve(repositoryRoot, "docs/PROJECT_FEATURES.md"), "utf8");
if (!/inventory_reservation_active[\s\S]{0,180}NOT NULL/i.test(currentFeatures)) {
  failures.push(
    "docs/PROJECT_FEATURES.md: missing the non-null inventory reservation ownership contract",
  );
}
if (
  /reads and mutations remain elevated for seven days|same seven-day window for mutations/i.test(
    currentFeatures,
  )
) {
  failures.push(
    "docs/PROJECT_FEATURES.md: still documents seven-day mutation authorization without step-up",
  );
}

const composeBase = readFileSync(resolve(repositoryRoot, "docker-compose.yml"), "utf8").replace(
  /\r\n/g,
  "\n",
);
const composeProduction = readFileSync(
  resolve(repositoryRoot, "docker-compose.prod.yml"),
  "utf8",
).replace(/\r\n/g, "\n");
const productionAppBlock =
  composeProduction.match(/\n\x20{2}app:\n([\s\S]*?)(?=\n\x20{2}[a-z0-9-]+:|$)/)?.[1] ?? "";
const productionWorkerBlock =
  composeProduction.match(/\n\x20{2}worker:\n([\s\S]*?)(?=\n\x20{2}[a-z0-9-]+:|$)/)?.[1] ?? "";
if (!/ports:\s*!override\s*\[\]/.test(productionAppBlock)) {
  failures.push("docker-compose.prod.yml: production app must not publish a host port");
}
for (const serviceName of ["db", "rustfs"]) {
  const serviceBlock =
    composeProduction.match(
      new RegExp(`\\n  ${serviceName}:\\n([\\s\\S]*?)(?=\\n  [a-z0-9-]+:|$)`),
    )?.[1] ?? "";
  if (/^\s+ports:/m.test(serviceBlock) && !/ports:\s*!override\s*\[\]/.test(serviceBlock)) {
    failures.push(
      `docker-compose.prod.yml: production ${serviceName} must not publish a host port`,
    );
  }
}
for (const setting of [
  "MAIL_TRANSACTION_RETENTION_DAYS",
  "MAIL_TRANSACTION_CLEANUP_INTERVAL_SECONDS",
  "MAIL_TRANSACTION_CLEANUP_BATCH_SIZE",
  "MAIL_TRANSACTION_CLEANUP_MAX_BATCHES_PER_CYCLE",
]) {
  if (!new RegExp(`^\\s+${setting}:`, "m").test(productionWorkerBlock)) {
    failures.push(`docker-compose.prod.yml: worker is missing ${setting}`);
  }
}
if (!/ports:\s*\n\s+-\s+"8000:8000"/.test(composeBase)) {
  failures.push("docker-compose.yml: local development app must retain port 8000");
}
for (const nginxPath of ["nginx/snippets/api.conf", "nginx/nginx.dev.conf"]) {
  const nginxSource = readFileSync(resolve(repositoryRoot, nginxPath), "utf8");
  for (const webhookPath of ["/api/v1/webhooks/usesend", "/api/webhooks/usesend"]) {
    if (!nginxSource.includes(`location = ${webhookPath}`)) {
      failures.push(`${nginxPath}: missing exact protected webhook location ${webhookPath}`);
    }
  }
  if ((nginxSource.match(/proxy_request_buffering off;/g) ?? []).length < 2) {
    failures.push(`${nginxPath}: both webhook locations must disable request buffering`);
  }
}
const workerSource = readFileSync(resolve(repositoryRoot, "backend/app/worker.py"), "utf8");
// Derive the supervised loop names instead of hard-coding them, so a new loop
// cannot be added to the worker without also being documented.
const derivedWorkerLoops = deriveWorkerLoops(workerSource);
if (derivedWorkerLoops.length < 7) {
  failures.push(
    `backend/app/worker.py: could not derive supervised loops (found ${derivedWorkerLoops.length})`,
  );
}
const workerArchitecture = readFileSync(
  resolve(repositoryRoot, "docs/architecture/ARCHITECTURE_UNDERSTANDING.md"),
  "utf8",
);
const workerReliability = readFileSync(resolve(repositoryRoot, "docs/RELIABILITY.md"), "utf8");
const workerLoopCoverage = findUndocumentedWorkerLoops(
  derivedWorkerLoops,
  workerArchitecture,
  workerReliability,
);
for (const loopName of workerLoopCoverage.unmapped) {
  failures.push(
    `scripts/documentation-facts.mjs: worker loop ${loopName} has no documentation term mapping`,
  );
}
for (const loopName of workerLoopCoverage.undocumented) {
  const acceptedTerms = WORKER_LOOP_DOCUMENTATION_TERMS[loopName] ?? [];
  failures.push(
    `worker loop ${loopName} is not named in docs/architecture/ARCHITECTURE_UNDERSTANDING.md or docs/RELIABILITY.md (expected one of: ${acceptedTerms.join(", ")})`,
  );
}
for (const requiredWorkerTerm of ["mail-transaction-retention", "invoice-object-cleanup"]) {
  if (!workerArchitecture.includes(requiredWorkerTerm)) {
    failures.push(
      `docs/architecture/ARCHITECTURE_UNDERSTANDING.md: missing worker loop ${requiredWorkerTerm}`,
    );
  }
}

function pythonStringSet(source, constantName) {
  const match = source.match(new RegExp(`${constantName}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) return [];
  return [...match[1].matchAll(/["']([a-z_]+)["']/g)].map((item) => item[1]).sort();
}

const lifecycleDocument = readFileSync(
  resolve(repositoryRoot, "docs/BUSINESS_LIFECYCLES.md"),
  "utf8",
);
const buyerLifecycleSource = readFileSync(
  resolve(repositoryRoot, "backend/app/modules/buyers/lifecycle.py"),
  "utf8",
);
const orderStateSource = readFileSync(
  resolve(repositoryRoot, "backend/app/modules/orders/state_machine.py"),
  "utf8",
);
for (const [name, statuses] of [
  ["Buyer", pythonStringSet(buyerLifecycleSource, "BUYER_STATUSES")],
  ["Order", pythonStringSet(orderStateSource, "ORDER_STATUSES")],
]) {
  if (!statuses.length) {
    failures.push(`could not derive ${name} statuses for lifecycle documentation check`);
    continue;
  }
  const documentedMatch = lifecycleDocument.match(
    new RegExp(`Canonical ${name} statuses:([\\s\\S]*?)\\.\\n`),
  );
  const documentedStatuses = documentedMatch
    ? [...documentedMatch[1].matchAll(/`([a-z_]+)`/g)].map((item) => item[1]).sort()
    : [];
  if (JSON.stringify(documentedStatuses) !== JSON.stringify(statuses)) {
    failures.push(
      `docs/BUSINESS_LIFECYCLES.md: canonical ${name} statuses ${JSON.stringify(documentedStatuses)} do not match executable ${JSON.stringify(statuses)}`,
    );
  }
}

// Retired DOT outputs are not authoritative. Compare the maintained lifecycle
// diagram with the actual Python policy, including explicit override edges.
const executableOrderEdges = JSON.parse(
  execFileSync(
    "python3",
    [
      "-c",
      `
import ast, json, sys
tree = ast.parse(open(sys.argv[1], encoding="utf-8").read())
values = {}
for node in tree.body:
    target = node.target if isinstance(node, ast.AnnAssign) else node.targets[0] if isinstance(node, ast.Assign) else None
    if isinstance(target, ast.Name) and target.id in {"ORDER_TRANSITIONS", "ORDER_OVERRIDE_TRANSITIONS"}:
        values[target.id] = ast.literal_eval(node.value)
edges = [(a,b) for a,targets in values["ORDER_TRANSITIONS"].items() for b in targets]
edges.extend(values["ORDER_OVERRIDE_TRANSITIONS"])
print(json.dumps(sorted(edges)))
`,
      resolve(repositoryRoot, "backend/app/modules/orders/state_machine.py"),
    ],
    { encoding: "utf8" },
  ),
);
for (const issue of findOrderDiagramDrift(lifecycleDocument, executableOrderEdges)) {
  failures.push(`docs/BUSINESS_LIFECYCLES.md: ${issue}`);
}

const vectorConfig = readFileSync(
  resolve(repositoryRoot, "observability/vector/vector.toml"),
  "utf8",
);
const vectorIncludeMatch = vectorConfig.match(/include_containers\s*=\s*\[([^\]]*)\]/);
const vectorIncludedContainers = vectorIncludeMatch
  ? [...vectorIncludeMatch[1].matchAll(/["']([^"']+)["']/g)].map((item) => item[1])
  : [];
if (!vectorIncludedContainers.length) {
  failures.push(
    "observability/vector/vector.toml: could not derive docker_logs include_containers",
  );
}

const criticalCentralLogContainers = ["ckc-worker-1", "alphatrade-health-monitor"];
const operationalLoggingDocuments = [
  "README.md",
  "docs/CI_CD_SELF_HOSTED_RUNNERS.md",
  "docs/DEBUGGING.md",
  "docs/MAINTAINER_LOG_OPERATIONS.md",
  "docs/PRODUCTION_DEPLOYMENT.md",
  "docs/RELIABILITY.md",
  "docs/VPS-INFRASTRUCTURE.md",
];
for (const container of criticalCentralLogContainers) {
  if (!vectorIncludedContainers.includes(container)) {
    failures.push(`observability/vector/vector.toml: central logging must include ${container}`);
  }
  for (const relativePath of operationalLoggingDocuments) {
    const markdown = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
    if (!markdown.includes(container)) {
      failures.push(
        `${relativePath}: central logging coverage must name Vector input ${container}`,
      );
    }
  }
}

const staleWorkerExclusionPatterns = [
  /worker[^.\n]{0,180}(?:not ingested|not present|absent|excluded?)[^.\n]{0,80}(?:Vector|Loki)/i,
  /worker[^.\n]{0,180}lacks?[^.\n]{0,80}centralized log ingestion/i,
  /(?:Vector|Loki)[^.\n]{0,180}(?:does not send|excludes?)[^.\n]{0,80}(?:worker|ckc-worker-1)/i,
];
if (vectorIncludedContainers.includes("ckc-worker-1")) {
  for (const relativePath of operationalLoggingDocuments) {
    const markdown = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
    if (staleWorkerExclusionPatterns.some((pattern) => pattern.test(markdown))) {
      failures.push(
        `${relativePath}: claims the worker is excluded from Vector/Loki, contradicting vector.toml`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Derived assertions. Each one reads a source of truth from the checkout so the
// documentation cannot silently fall behind it. The derivations and matchers
// live in ./documentation-facts.mjs and are exercised by check-docs.test.mjs.
// ---------------------------------------------------------------------------

function workspaceScriptNames() {
  const manifestPaths = [
    "package.json",
    "buyers-frontend/package.json",
    "admin-frontend/package.json",
    "super-admin-frontend/package.json",
    "packages/shared/package.json",
    "auth-service/package.json",
  ];
  const scriptsByScope = new Map();
  for (const relativePath of manifestPaths) {
    const absolutePath = resolve(repositoryRoot, relativePath);
    if (!existsSync(absolutePath)) continue;
    const manifest = JSON.parse(readFileSync(absolutePath, "utf8"));
    const scope = relativePath === "package.json" ? "root" : manifest.name;
    if (!scope) continue;
    scriptsByScope.set(scope, new Set(Object.keys(manifest.scripts ?? {})));
  }
  return scriptsByScope;
}

const scriptsByScope = workspaceScriptNames();
const derivedTemplateNames = deriveMailTemplateNames(
  readFileSync(resolve(repositoryRoot, "auth-service/src/templates.ts"), "utf8"),
);
if (!derivedTemplateNames.length) {
  failures.push("auth-service/src/templates.ts: could not derive MAIL_TEMPLATE_NAMES");
}

const workflowDirectory = resolve(repositoryRoot, ".github/workflows");
const workflowFiles = existsSync(workflowDirectory)
  ? readdirSync(workflowDirectory)
      .filter((entry) => /\.ya?ml$/.test(entry))
      .sort()
  : [];
const workflowNames = deriveWorkflowNames(
  workflowFiles.map((entry) => readFileSync(resolve(workflowDirectory, entry), "utf8")),
);
const cicdOperationsDocument = readFileSync(
  resolve(repositoryRoot, "docs/GITHUB_CI_CD_OPERATIONS.md"),
  "utf8",
);
const derivedWorkerServices = deriveWorkerServices(
  readFileSync(resolve(repositoryRoot, "docker-compose.prod.yml"), "utf8"),
);
if (!derivedWorkerServices.length) {
  failures.push("docker-compose.prod.yml: could not derive worker service names");
}
const debuggingDocument = readFileSync(resolve(repositoryRoot, "docs/DEBUGGING.md"), "utf8");

for (const relativePath of presentMarkdownFiles) {
  const markdown = readFileSync(resolve(repositoryRoot, relativePath), "utf8");

  // The repository pins pnpm, so a bare npm command does not work here. Dated
  // baselines are exempt because they quote the command form of their snapshot.
  if (!COMMAND_VOCABULARY_EXEMPTIONS.has(relativePath)) {
    for (const line of findBareNpmCommands(markdown)) {
      failures.push(
        `${relativePath}:${line}: uses a bare npm command; this repository requires pnpm`,
      );
    }
  }

  for (const finding of findUnknownScripts(markdown, scriptsByScope)) {
    failures.push(
      `${relativePath}:${finding.line}: documents unknown script pnpm run ${finding.script} for workspace ${finding.scope}`,
    );
  }

  for (const finding of findTemplateCountClaims(markdown, derivedTemplateNames.length)) {
    failures.push(
      `${relativePath}:${finding.line}: claims ${finding.claimed} mail templates; auth-service/src/templates.ts defines ${derivedTemplateNames.length}`,
    );
  }

  for (const finding of findCompetingHeadClaims(markdown, migrationHead)) {
    failures.push(
      `${relativePath}:${finding.line}: calls revision ${finding.revision} current; the derived head is ${migrationHead}`,
    );
  }

  for (const finding of findTrackedCountClaims(markdown, markdownFiles.length)) {
    failures.push(
      `${relativePath}:${finding.line}: claims ${finding.claimed} tracked Markdown files; the gate counts ${markdownFiles.length}`,
    );
  }

  for (const match of markdown.matchAll(/\.github\/workflows\/([A-Za-z0-9_.-]+\.ya?ml)/g)) {
    if (!workflowFiles.includes(match[1])) {
      failures.push(
        `${relativePath}:${lineNumberAt(markdown, match.index)}: cites absent workflow ${match[1]}`,
      );
    }
  }
}

// The template catalog must list exactly the derived names.
const emailTemplateDocument = readFileSync(
  resolve(repositoryRoot, "docs/EMAIL_TEMPLATES.md"),
  "utf8",
);
const documentedTemplateNames = extractTemplateMatrixNames(emailTemplateDocument);
if (derivedTemplateNames.length && documentedTemplateNames === null) {
  failures.push(
    "docs/EMAIL_TEMPLATES.md: missing the required ## 3. Data Fields template matrix section",
  );
} else if (derivedTemplateNames.length) {
  if (
    JSON.stringify([...documentedTemplateNames].sort()) !==
    JSON.stringify([...derivedTemplateNames].sort())
  ) {
    failures.push(
      "docs/EMAIL_TEMPLATES.md: the data-field matrix does not list exactly the MAIL_TEMPLATE_NAMES set",
    );
  }
}

// The workflow inventory must be complete in its owning document.
for (const [index, entry] of workflowFiles.entries()) {
  if (!cicdOperationsDocument.includes(entry)) {
    failures.push(
      `docs/GITHUB_CI_CD_OPERATIONS.md: missing workflow file .github/workflows/${entry}`,
    );
  }
  const workflowName = workflowNames[index];
  if (workflowName && !cicdOperationsDocument.includes(workflowName)) {
    failures.push(
      `docs/GITHUB_CI_CD_OPERATIONS.md: missing workflow name ${workflowName} from ${entry}`,
    );
  }
}

// Every production worker service must be centrally ingested and documented.
for (const service of derivedWorkerServices) {
  const containerName = expectedWorkerContainerName(service);
  if (!vectorIncludedContainers.includes(containerName)) {
    failures.push(
      `observability/vector/vector.toml: central logging must include worker container ${containerName}`,
    );
  }
  if (!debuggingDocument.includes(containerName)) {
    failures.push(`docs/DEBUGGING.md: must name worker container ${containerName}`);
  }
}

const packageJson = JSON.parse(readFileSync(resolve(repositoryRoot, "package.json"), "utf8"));
if (packageJson.scripts?.["check:docs"] !== "node scripts/check-docs.mjs") {
  failures.push("package.json: check:docs must execute node scripts/check-docs.mjs");
}

if (warnings.length) {
  console.warn(`Documentation warnings (${warnings.length}):`);
  for (const warning of warnings) console.warn(`- ${warning}`);
}

if (failures.length) {
  console.error(`Documentation checks failed (${failures.length}):`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  `Documentation checks passed: ${markdownFiles.length} tracked Markdown files, relative links valid, index complete, migration head ${migrationHead}.`,
);
