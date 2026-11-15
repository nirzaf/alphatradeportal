import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceRoots = [
  "buyers-frontend/src/",
  "admin-frontend/src/",
  "super-admin-frontend/src/",
  "packages/shared/src/",
];
const ignoreMarker = /ui-feedback-ignore:\s*\S.{4,}/i;

function runGit(args, options = {}) {
  return execFileSync("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    stdio: options.stdio ?? "pipe",
  }).trim();
}

function baseForDiff() {
  const pullRequestBase = process.env.GITHUB_BASE_REF;
  if (pullRequestBase) {
    runGit(["fetch", "--no-tags", "--depth=1", "origin", pullRequestBase]);
    return runGit(["rev-parse", "FETCH_HEAD"]);
  }

  try {
    return runGit(["rev-parse", "HEAD^1"]);
  } catch {
    throw new Error("UI feedback check needs a parent commit or GITHUB_BASE_REF");
  }
}

function sourcePath(filename) {
  return (
    /\.(?:ts|tsx)$/.test(filename) &&
    sourceRoots.some((root) => filename.startsWith(root)) &&
    !/(?:^|\/)(?:test|tests|__tests__|e2e|\.stories)\//.test(filename)
  );
}

function changedLinesFromDiff(diff) {
  const linesByFile = new Map();
  let filename = null;
  let lineNumber = 0;

  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) {
      filename = line.slice("+++ b/".length);
      continue;
    }
    if (line.startsWith("@@")) {
      const hunk = line.match(/\+(\d+)(?:,(\d+))?\s+@@/);
      lineNumber = hunk ? Number(hunk[1]) : 0;
      continue;
    }
    if (!filename || !lineNumber || !sourcePath(filename)) continue;

    if (line.startsWith("+") && !line.startsWith("+++")) {
      const changed = linesByFile.get(filename) ?? new Set();
      changed.add(lineNumber);
      linesByFile.set(filename, changed);
      lineNumber += 1;
    } else if (line.startsWith(" ")) {
      lineNumber += 1;
    }
  }

  return linesByFile;
}

function changedSourceLines() {
  const base = baseForDiff();
  const diff = runGit([
    "diff",
    "--no-ext-diff",
    "--no-color",
    "--unified=0",
    base,
    "--",
    ...sourceRoots,
  ]);
  const changed = changedLinesFromDiff(diff);
  const untracked = runGit(["ls-files", "--others", "--exclude-standard", "--", ...sourceRoots]);
  for (const filename of untracked.split("\n").filter(sourcePath)) {
    const source = readFileSync(resolve(repositoryRoot, filename), "utf8");
    changed.set(
      filename,
      new Set(Array.from({ length: source.split("\n").length }, (_, index) => index + 1)),
    );
  }
  return changed;
}

function nodeTouchesAddedLine(node, sourceFile, changedLines) {
  if (!changedLines) return true;
  const fileLines =
    changedLines instanceof Set
      ? changedLines
      : changedLines.get(relative(repositoryRoot, sourceFile.fileName).split(sep).join("/"));
  if (!fileLines) return false;
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  for (let line = start; line <= end; line += 1) {
    if (fileLines.has(line)) return true;
  }
  return false;
}

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) {
    const root = calleeName(expression.expression);
    return root ? `${root}.${expression.name.text}` : expression.name.text;
  }
  return "";
}

function isUiSink(name) {
  return (
    /^set\w*(?:error|message|feedback|notice)$/i.test(name) ||
    /^(?:showToast|toast|toast\.(?:error|warning|info)|notifyUser|announceError)$/i.test(name)
  );
}

function isDiagnosticCall(expression) {
  const name = calleeName(expression);
  return (
    /^(?:console|logger|log)\.(?:debug|info|warn|error)$/i.test(name) ||
    /^(?:captureException|captureError|reportException|trackError)$/i.test(name)
  );
}

function hasIgnoreReason(sourceText, node) {
  const prefix = sourceText.slice(Math.max(0, node.getStart() - 240), node.getStart());
  return ignoreMarker.test(prefix);
}

function hasCancellationHandling(node, sourceFile) {
  return /(?:signal\.aborted|AbortError|isAbort(?:ed)?|isCancel(?:led|ed)|\bcancelled\b|\bcanceled\b)/i.test(
    node.getText(sourceFile),
  );
}

function isDiagnosticStatement(statement) {
  return (
    ts.isExpressionStatement(statement) &&
    ts.isCallExpression(statement.expression) &&
    isDiagnosticCall(statement.expression.expression)
  );
}

function isSilentReturn(statement) {
  return ts.isReturnStatement(statement) && !statement.expression;
}

function hasUserOutcome(node) {
  let found = false;
  function visit(current) {
    if (
      (ts.isCallExpression(current) && isUiSink(calleeName(current.expression))) ||
      ts.isThrowStatement(current)
    ) {
      found = true;
    }
    if (!found) ts.forEachChild(current, visit);
  }
  visit(node);
  return found;
}

function isRawMessageAccess(node, caughtName) {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "message" &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === caughtName
  );
}

function collectAliasesIn(node, caughtName) {
  const aliases = new Set();
  function visit(current) {
    if (
      ts.isVariableDeclaration(current) &&
      ts.isIdentifier(current.name) &&
      current.initializer &&
      isRawMessageAccess(current.initializer, caughtName)
    ) {
      aliases.add(current.name.text);
    }
    ts.forEachChild(current, visit);
  }
  visit(node);
  return aliases;
}

function containsRawMessage(node, caughtName, aliases) {
  let found = false;
  function visit(current) {
    if (isRawMessageAccess(current, caughtName)) found = true;
    if (ts.isIdentifier(current) && aliases.has(current.text)) found = true;
    if (!found) ts.forEachChild(current, visit);
  }
  visit(node);
  return found;
}

function lineNumber(node, sourceFile) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function analyzeSource(source, filename = "fixture.tsx", changedLines = null) {
  const scriptKind = filename.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const findings = [];

  function addFinding(node, rule, message) {
    if (nodeTouchesAddedLine(node, sourceFile, changedLines)) {
      findings.push({ line: lineNumber(node, sourceFile), rule, message });
    }
  }

  function visitCatchClause(catchClause) {
    const caughtName =
      catchClause.variableDeclaration && ts.isIdentifier(catchClause.variableDeclaration.name)
        ? catchClause.variableDeclaration.name.text
        : null;
    const statements = catchClause.block.statements;
    const cancellationHandled = hasCancellationHandling(catchClause.block, sourceFile);
    const ignored =
      hasIgnoreReason(source, catchClause) ||
      (cancellationHandled && hasUserOutcome(catchClause.block));

    const diagnosticOnly = statements.length > 0 && statements.every(isDiagnosticStatement);
    const silentOnly = statements.length > 0 && statements.every(isSilentReturn);
    if (
      !ignored &&
      (statements.length === 0 ||
        diagnosticOnly ||
        silentOnly ||
        (cancellationHandled && !hasUserOutcome(catchClause.block)))
    ) {
      addFinding(
        catchClause,
        statements.length === 0
          ? "empty-catch"
          : diagnosticOnly
            ? "diagnostic-only-catch"
            : cancellationHandled
              ? "cancellation-only-catch"
              : "silent-catch",
        "Explain this suppressed failure with a user-visible outcome or a ui-feedback-ignore reason.",
      );
    }

    if (caughtName) {
      const aliases = collectAliasesIn(catchClause.block, caughtName);
      function visitSink(node) {
        if (ts.isCallExpression(node) && isUiSink(calleeName(node.expression))) {
          if (
            node.arguments.some((argument) => containsRawMessage(argument, caughtName, aliases))
          ) {
            addFinding(
              node,
              "raw-error-ui",
              "Map caught exception details to a safe, actionable message before showing them.",
            );
          }
        } else if (
          ts.isJsxExpression(node) &&
          containsRawMessage(node.expression, caughtName, aliases)
        ) {
          addFinding(
            node,
            "raw-error-ui",
            "Do not render caught exception text directly; use safe, actionable feedback.",
          );
        }
        ts.forEachChild(node, visitSink);
      }
      visitSink(catchClause.block);
    }
  }

  function visitPromiseCatch(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "catch"
    ) {
      const callback = node.arguments[0];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        const body = callback.body;
        const empty =
          (ts.isBlock(body) && body.statements.length === 0) ||
          (!ts.isBlock(body) && /^(?:undefined|null|void 0)$/.test(body.getText(sourceFile)));
        const silentOnly =
          ts.isBlock(body) && body.statements.length > 0 && body.statements.every(isSilentReturn);
        const diagnosticOnly =
          ts.isBlock(body) &&
          body.statements.every(isDiagnosticStatement) &&
          body.statements.length > 0;
        const cancellationHandled = hasCancellationHandling(body, sourceFile);
        const ignored =
          hasIgnoreReason(source, node) || (cancellationHandled && hasUserOutcome(body));
        if (
          !ignored &&
          (empty || diagnosticOnly || silentOnly || (cancellationHandled && !hasUserOutcome(body)))
        ) {
          addFinding(
            node,
            empty
              ? "empty-promise-catch"
              : diagnosticOnly
                ? "diagnostic-only-promise-catch"
                : cancellationHandled
                  ? "cancellation-only-promise-catch"
                  : "silent-promise-catch",
            "Explain this suppressed promise failure with a visible outcome or a ui-feedback-ignore reason.",
          );
        }

        const caughtName =
          callback.parameters[0] && ts.isIdentifier(callback.parameters[0].name)
            ? callback.parameters[0].name.text
            : null;
        if (caughtName) {
          const aliases = collectAliasesIn(body, caughtName);
          function visitSink(current) {
            if (ts.isCallExpression(current) && isUiSink(calleeName(current.expression))) {
              if (
                current.arguments.some((argument) =>
                  containsRawMessage(argument, caughtName, aliases),
                )
              ) {
                addFinding(
                  current,
                  "raw-error-ui",
                  "Map caught exception details to a safe, actionable message before showing them.",
                );
              }
            } else if (
              ts.isJsxExpression(current) &&
              containsRawMessage(current.expression, caughtName, aliases)
            ) {
              addFinding(
                current,
                "raw-error-ui",
                "Do not render caught exception text directly; use safe, actionable feedback.",
              );
            }
            ts.forEachChild(current, visitSink);
          }
          visitSink(body);
        }
      }
    }
  }

  function visit(node) {
    if (ts.isCatchClause(node)) visitCatchClause(node);
    visitPromiseCatch(node);
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return findings;
}

function main() {
  const changed = changedSourceLines();
  const findings = [];
  for (const [filename, lines] of changed) {
    const absolutePath = resolve(repositoryRoot, filename);
    for (const finding of analyzeSource(
      readFileSync(absolutePath, "utf8"),
      absolutePath,
      changed,
    )) {
      findings.push({ filename, ...finding });
    }
    if (lines.size === 0) changed.delete(filename);
  }

  if (findings.length) {
    for (const finding of findings) {
      console.error(`${finding.filename}:${finding.line} [${finding.rule}] ${finding.message}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`UI feedback regression check passed (${changed.size} changed source files).`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();

export { analyzeSource, changedLinesFromDiff, isUiSink };
