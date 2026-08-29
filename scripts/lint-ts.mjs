import { ESLint } from "eslint";
import { compareSnapshot, collectEslintSnapshot, readBaseline } from "./check-quality-ratchet.mjs";

const eslint = new ESLint();
const results = await eslint.lintFiles(["."]);
const formatter = await eslint.loadFormatter("stylish");
const formatted = await formatter.format(results);
if (formatted) process.stdout.write(formatted);

const current = collectEslintSnapshot(results);
const baseline = readBaseline().eslint;
const failures = compareSnapshot("ESLint", baseline, current, {
  requireBaselineSync: false,
});

console.log(
  `ESLint ratchet: ${current.warningCount} warnings, ${current.errorCount} errors ` +
    `(baseline ${baseline.warningCount} warnings).`,
);
if (failures.length > 0) {
  console.error(
    `ESLint warning ratchet failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`,
  );
  process.exitCode = 1;
}
