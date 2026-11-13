import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const baselinePath = resolve(repositoryRoot, "scripts/quality-baseline.json");

function normalizePath(filename) {
  const pathValue = filename.startsWith("file://") ? fileURLToPath(filename) : filename;
  const absolutePath = isAbsolute(pathValue) ? pathValue : resolve(repositoryRoot, pathValue);
  return relative(repositoryRoot, absolutePath).split(sep).join("/");
}

function sortedCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)),
  );
}

export function collectEslintSnapshot(results) {
  const warningEntries = {};
  let warningCount = 0;
  let errorCount = 0;
  for (const file of results) {
    for (const message of file.messages ?? []) {
      if (message.severity === 1) {
        warningCount += 1;
        const key = `${normalizePath(file.filePath)}::${message.ruleId ?? "<unknown>"}`;
        warningEntries[key] = (warningEntries[key] ?? 0) + 1;
      } else if (message.severity === 2) {
        errorCount += 1;
      }
    }
  }
  return { warningCount, errorCount, warningEntries: sortedCounts(warningEntries) };
}

export function collectPyrightSnapshot(result) {
  const warningEntries = {};
  let warningCount = 0;
  let errorCount = 0;
  for (const diagnostic of result.generalDiagnostics ?? []) {
    if (diagnostic.severity === "warning") {
      warningCount += 1;
      const key = `${normalizePath(diagnostic.file)}::${diagnostic.rule ?? "<unknown>"}`;
      warningEntries[key] = (warningEntries[key] ?? 0) + 1;
    } else if (diagnostic.severity === "error") {
      errorCount += 1;
    }
  }
  return { warningCount, errorCount, warningEntries: sortedCounts(warningEntries) };
}

export function compareSnapshot(tool, baseline, current, { requireBaselineSync = true } = {}) {
  const failures = [];
  if (requireBaselineSync && current.warningCount < baseline.warningCount) {
    failures.push(
      `${tool}: warning baseline must be lowered from ${baseline.warningCount} to ${current.warningCount}`,
    );
  }
  if (current.errorCount > 0) {
    failures.push(`${tool}: ${current.errorCount} errors are blocking`);
  }
  if (current.warningCount > baseline.warningCount) {
    failures.push(
      `${tool}: warning count increased from ${baseline.warningCount} to ${current.warningCount}`,
    );
  }
  for (const [key, count] of Object.entries(current.warningEntries)) {
    const baselineCount = baseline.warningEntries?.[key] ?? 0;
    if (baselineCount === 0) {
      failures.push(`${tool}: new warning category/file ${key}`);
    } else if (count > baselineCount) {
      failures.push(`${tool}: ${key} increased from ${baselineCount} to ${count}`);
    }
  }
  return failures;
}

export function compareQualitySnapshots(baseline, current, options) {
  const effectiveOptions = { requireBaselineSync: false, ...options };
  return [
    ...compareSnapshot("ESLint", baseline.eslint, current.eslint, effectiveOptions),
    ...compareSnapshot("Pyright", baseline.pyright, current.pyright, effectiveOptions),
  ];
}

function validateSnapshot(tool, snapshot) {
  if (
    !snapshot ||
    !Number.isInteger(snapshot.warningCount) ||
    !Number.isInteger(snapshot.errorCount)
  ) {
    throw new Error(`${tool} baseline snapshot has invalid counts`);
  }
  if (snapshot.warningCount < 0 || snapshot.errorCount < 0) {
    throw new Error(`${tool} baseline snapshot has negative counts`);
  }
  const entryCount = Object.values(snapshot.warningEntries ?? {}).reduce(
    (total, count) => total + count,
    0,
  );
  if (entryCount !== snapshot.warningCount) {
    throw new Error(`${tool} baseline warning entries do not match warningCount`);
  }
}

export function validateBaseline(baseline) {
  if (baseline?.schemaVersion !== 1) {
    throw new Error("Quality warning baseline schemaVersion must be 1");
  }
  validateSnapshot("ESLint", baseline.eslint);
  validateSnapshot("Pyright", baseline.pyright);
}

export function readBaseline() {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  validateBaseline(baseline);
  return baseline;
}

export function parseQualityToolResult(tool, result) {
  const output = result.stdout?.trim() ?? "";
  if (!output) {
    throw new Error(`${tool} returned no JSON output${result.stderr ? `: ${result.stderr}` : ""}`, {
      cause: result.error,
    });
  }
  let report;
  try {
    report = JSON.parse(output);
  } catch (error) {
    throw new Error(`Unable to parse ${tool} JSON output`, { cause: error });
  }
  const eslint = tool === "ESLint";
  if (eslint ? !Array.isArray(report) : !Array.isArray(report?.generalDiagnostics)) {
    throw new Error(`${tool} returned an invalid diagnostic report`);
  }
  if (result.error || result.status !== 0) {
    const diagnostics = eslint
      ? report.flatMap(({ filePath, messages }) =>
          (messages ?? []).map(
            ({ line, column, message }) => `${filePath}:${line ?? 1}:${column ?? 1}: ${message}`,
          ),
        )
      : report.generalDiagnostics.map(
          ({ file, range, message }) =>
            `${file}:${(range?.start?.line ?? 0) + 1}:${(range?.start?.character ?? 0) + 1}: ${message}`,
        );
    const details = [...diagnostics, result.stderr?.trim()].filter(Boolean).join("\n");
    throw new Error(
      `${tool} failed (${result.signal ?? result.status ?? "spawn error"})${details ? `\n${details}` : ""}`,
      { cause: result.error },
    );
  }
  return report;
}

function runJson(tool, args) {
  return parseQualityToolResult(
    tool,
    spawnSync("pnpm", ["exec", ...args], {
      cwd: repositoryRoot,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    }),
  );
}

export function collectQualitySnapshots() {
  const eslint = runJson("ESLint", ["eslint", ".", "--format", "json"]);
  const pyright = runJson("Pyright", ["pyright", "--outputjson"]);
  return {
    eslint: collectEslintSnapshot(eslint),
    pyright: collectPyrightSnapshot(pyright),
  };
}

function main() {
  const snapshots = collectQualitySnapshots();
  if (process.argv.includes("--write-baseline")) {
    if (snapshots.eslint.errorCount > 0 || snapshots.pyright.errorCount > 0) {
      throw new Error("Cannot write a quality warning baseline while errors exist");
    }
    try {
      const existingBaseline = readBaseline();
      const failures = compareQualitySnapshots(existingBaseline, snapshots, {
        requireBaselineSync: false,
      });
      if (failures.length > 0) {
        throw new Error(
          `Refusing to increase the quality warning baseline:\n${failures
            .map((failure) => `- ${failure}`)
            .join("\n")}`,
        );
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const baseline = {
      schemaVersion: 1,
      policy:
        "zero errors; the checked-in warning snapshot is a ceiling and warning category/file counts may not increase",
      ...snapshots,
    };
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
    console.log(`Quality warning baseline written to ${relative(repositoryRoot, baselinePath)}`);
    return;
  }

  const baseline = readBaseline();
  const failures = compareQualitySnapshots(baseline, snapshots);
  console.log(
    `Quality ratchet: ESLint ${snapshots.eslint.warningCount} warnings, ` +
      `Pyright ${snapshots.pyright.warningCount} warnings.`,
  );
  if (failures.length > 0) {
    console.error(
      `Quality warning ratchet failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
