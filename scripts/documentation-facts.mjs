/**
 * Derived documentation facts and pure drift matchers for `check-docs.mjs`.
 *
 * Every function here reads a source of truth from the checkout rather than a
 * hard-coded list, so the documentation gate notices when the code grows. The
 * matchers are pure (source in, diagnostics out) so they can be exercised with
 * fixtures in `scripts/check-docs.test.mjs`.
 */

/** Compare the maintained Mermaid lifecycle with executable normal/override edges. */
export function findOrderDiagramDrift(document, expectedEdges) {
  const diagram = [...document.matchAll(/```mermaid\s*\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .find((block) => /stateDiagram-v2/.test(block) && /^\s*submitted\s*-->/m.test(block));
  if (!diagram) return ["missing maintained order state diagram"];
  const actual = new Set(
    [...diagram.matchAll(/^\s*([a-z_]+)\s*-->\s*([a-z_]+)/gm)].map(
      (match) => `${match[1]} -> ${match[2]}`,
    ),
  );
  const expected = new Set(expectedEdges.map(([from, to]) => `${from} -> ${to}`));
  return [
    ...[...expected].filter((edge) => !actual.has(edge)).map((edge) => `missing ${edge}`),
    ...[...actual].filter((edge) => !expected.has(edge)).map((edge) => `unsupported ${edge}`),
  ];
}

/** Dated baselines quote the command form that was current at their snapshot. */
export const COMMAND_VOCABULARY_EXEMPTIONS = new Set([
  "docs/testing/TEST_AUTOMATION_PHASE0_PRECHANGE.md",
  "docs/testing/TEST_AUTOMATION_GAP_PLAN.md",
]);

/** A line that forbids a command must keep naming it, or the warning is lost. */
const PROHIBITION_LINE = /never run|must not run|do not run|must never/i;
const BARE_NPM_COMMAND =
  /(^|[^pA-Za-z0-9])npm\s+(?:run|start|test|ci|install|exec|update|uninstall|publish|pack|version|audit|outdated|prune|config|link|root|prefix|whoami|help|init|view|search|login|logout|add|remove|dedupe|fund|doctor|cache|completion|query|pkg|explore|owner|team|deprecate|dist-tag|access|token|profile|set|get|edit)\b/i;
const DOCUMENTED_COMMAND =
  /\bbun(?:\s+run\s+([a-z0-9][a-z0-9:_-]*)|\s+--filter\s+([A-Za-z0-9@_./-]+)\s+(?:run\s+)?(?!exec\b|x\b|install\b|add\b|remove\b)([a-z0-9][a-z0-9:_-]*))|\bpnpm(?:\s+--filter\s+([A-Za-z0-9@_./-]+))?\s+run\s+([a-z0-9][a-z0-9:_-]*)/g;
const TRACKED_COUNT_CLAIM = /(\d{2,3})\s+tracked\s+Markdown\s+files/gi;
const CURRENT_HEAD_CLAIM =
  /(?:(?:is\s+the\s+)?(?<!then-)\bcurrent(?:\s+[a-z-]+){0,3}\s+(?:head|baseline)(?:\s+is)?\s*(?:[,:;=-]\s*)?(?:migration\s+)?`?(0\d{2})(?:_[a-z0-9_]+)?`?|`?(0\d{2})(?:_[a-z0-9_]+)?`?\s+(?:is\s+)?(?:the\s+)?(?<!then-)\bcurrent(?:\s+[a-z-]+){0,3}\s+(?:head|baseline))/gi;
const MIGRATION_HEAD_BANNER =
  /^[ \t]*(?:>\s*)?\*\*Backend migration head:\*\*\s*`(0\d{2}_[a-z0-9_]+)`/gim;

/** Phrases that state how many mail templates exist. */
export const TEMPLATE_COUNT_PHRASES = [
  /\((\d{2,3})\s+Templates\)/gi,
  /\bAll\s+(\d{2,3})\s+(?:email|English)\s+templates\b/gi,
  /\b(\d{2,3})\s+branded\s+(?:English\s+)?templates\b/gi,
  /\ball\s+(\d{2,3})\s+auth-service mail templates\b/gi,
  /\b(\d{2,3})\s+(?:professional|trilingual)[a-z ()/]*mail definitions\b/gi,
  /(?<!\()\b(\d{2,3})\s+templates\b/gi,
];

/**
 * Accepted documentation wording per supervised worker loop. A loop absent from
 * this map is itself a gate failure, which forces the map and the docs to be
 * updated together with the worker.
 */
export const WORKER_LOOP_DOCUMENTATION_TERMS = {
  outbox: ["outbox"],
  campaign_fanout: ["campaign-fanout", "campaign fan-out"],
  product_image: ["product-image"],
  image_variants: ["image-variants", "image variants"],
  media: ["media-library enhancement", "media enhancement", "media jobs"],
  product_upload: ["staged-upload", "staged upload"],
  reservation_expiry: ["reservation-expiry", "reservation expiry"],
  invoice_cleanup: ["invoice-object-cleanup"],
  mail_transaction_cleanup: ["mail-transaction-retention"],
  catalog_analytics_cleanup: ["catalog-analytics-cleanup", "catalog-analytics retention"],
  feedback_artifact_cleanup: ["feedback-artifact-cleanup", "feedback-artifact cleanup"],
  stock_alert: ["stock-alert", "stock alert"],
  whatsapp: ["WhatsApp queue"],
  facebook_health: ["Facebook Page health"],
  task_reminder: ["task-reminder", "task reminder"],
  claim_artifact_cleanup: ["claim-artifact-cleanup"],
  idempotency_key_cleanup: ["idempotency-key-cleanup", "idempotency-key retention"],
};

function lineNumberAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

/** Supervised loop names declared by `backend/app/worker.py`. */
export function deriveWorkerLoops(workerSource) {
  const loopBlock =
    workerSource.match(/def _worker_loops\(\):[\s\S]*?loops = \(([\s\S]*?)\n {4}\)/)?.[1] ?? "";
  return [...loopBlock.matchAll(/\("([a-z_]+)",/g)].map((match) => match[1]);
}

/** Template names declared by `auth-service/src/templates.ts`. */
export function deriveMailTemplateNames(templateSource) {
  const nameBlock = templateSource.match(
    /MAIL_TEMPLATE_NAMES\s*=\s*\[\s*([\s\S]*?)\]\s*as const/,
  )?.[1];
  return nameBlock ? [...nameBlock.matchAll(/"([a-z0-9-]+)"/g)].map((match) => match[1]) : [];
}

/** Workflow file names declared under `.github/workflows`. */
export function deriveWorkflowNames(workflowSources) {
  return workflowSources.map((source) => source.match(/^name:\s*(.+)$/m)?.[1].trim() ?? "");
}

/** Template names listed in the required email data-field matrix, or null if absent. */
export function extractTemplateMatrixNames(markdown) {
  const section = markdown.split("## 3. Data Fields")[1]?.split("## 4.")[0];
  if (section === undefined) return null;
  return [...section.matchAll(/^\|\s*`([a-z0-9-]+)`/gm)].map((match) => match[1]);
}

/** Production worker Compose service names, hence expected container names. */
export function deriveWorkerServices(composeSource) {
  return [...composeSource.matchAll(/^ {2}(worker(?:-[a-z0-9]+)*):$/gm)].map((match) => match[1]);
}

export function expectedWorkerContainerName(serviceName) {
  return `ckc-${serviceName}-1`;
}

/** Lines that invoke npm where the repository requires bun. */
export function findBareNpmCommands(markdown) {
  const findings = [];
  markdown.split("\n").forEach((line, index) => {
    if (PROHIBITION_LINE.test(line)) return;
    if (BARE_NPM_COMMAND.test(line)) findings.push(index + 1);
  });
  return findings;
}

/**
 * `bun run <name>` or `bun --filter <pkg> <name>` invocations whose script is
 * not declared in the selected workspace. Unfiltered commands run from the
 * repository root; filtered commands are checked against the named package.
 */
export function findUnknownScripts(markdown, scriptsByScope) {
  const findings = [];
  for (const match of markdown.matchAll(DOCUMENTED_COMMAND)) {
    const scope = match[2] ?? match[4] ?? "root";
    const script = match[1] ?? match[3] ?? match[5];
    const scripts = scriptsByScope.get(scope);
    if (!scripts?.has(script)) {
      findings.push({ line: lineNumberAt(markdown, match.index), scope, script });
    }
  }
  return findings;
}

/** Stated mail-template counts that disagree with the derived catalog size. */
export function findTemplateCountClaims(markdown, expectedCount) {
  const findings = [];
  for (const pattern of TEMPLATE_COUNT_PHRASES) {
    pattern.lastIndex = 0;
    for (const match of markdown.matchAll(pattern)) {
      if (Number(match[1]) !== expectedCount) {
        findings.push({ line: lineNumberAt(markdown, match.index), claimed: Number(match[1]) });
      }
    }
  }
  return findings;
}

/** Revisions described as current that are not the derived head. */
export function findCompetingHeadClaims(markdown, migrationHead) {
  const headNumber = migrationHead.match(/^(\d{3})_/)?.[1] ?? "";
  const findings = [];
  CURRENT_HEAD_CLAIM.lastIndex = 0;
  for (const match of markdown.matchAll(CURRENT_HEAD_CLAIM)) {
    const revision = match[1] ?? match[2];
    if (!revision) continue;
    if (revision !== headNumber) {
      findings.push({ line: lineNumberAt(markdown, match.index), revision });
    }
  }
  MIGRATION_HEAD_BANNER.lastIndex = 0;
  for (const match of markdown.matchAll(MIGRATION_HEAD_BANNER)) {
    if (match[1] !== migrationHead) {
      findings.push({ line: lineNumberAt(markdown, match.index), revision: match[1] });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** Hard-coded tracked-Markdown counts that disagree with the real count. */
export function findTrackedCountClaims(markdown, actualCount) {
  const findings = [];
  for (const match of markdown.matchAll(TRACKED_COUNT_CLAIM)) {
    if (Number(match[1]) !== actualCount) {
      findings.push({ line: lineNumberAt(markdown, match.index), claimed: Number(match[1]) });
    }
  }
  return findings;
}

/** Worker loops that no accepted term names in the supplied documents. */
export function findUndocumentedWorkerLoops(loops, ...documents) {
  const undocumented = [];
  const unmapped = [];
  for (const loop of loops) {
    const acceptedTerms = WORKER_LOOP_DOCUMENTATION_TERMS[loop];
    if (!acceptedTerms) {
      unmapped.push(loop);
      continue;
    }
    if (!acceptedTerms.some((term) => documents.some((document) => document.includes(term)))) {
      undocumented.push(loop);
    }
  }
  return { undocumented, unmapped };
}

// These exact repository-owned agent files retain host-local repository context.
// They remain indexed and link-checked; the machine path is configuration data.
export function isGeneratedAgentRule(relativePath) {
  return /^(?:\.claude|\.codex)\/rules\/(?:AGENT_COLLABORATION|REPOSITORY_GOVERNANCE)\.md$/.test(
    relativePath,
  );
}

export function countMarkdownH1(markdown) {
  let insideFence = false;
  let previousLine = "";
  let count = 0;
  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (/^\s*(```|~~~)/.test(line)) {
      insideFence = !insideFence;
      previousLine = "";
      continue;
    }
    if (!insideFence) {
      if (/^#\s+\S.+$/.test(line)) count += 1;
      else if (/^ {0,3}=+\s*$/.test(line) && previousLine.trim()) count += 1;
      previousLine = line;
    }
  }
  return count;
}
