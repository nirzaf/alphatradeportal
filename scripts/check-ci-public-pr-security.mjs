import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readWorkflow = (name) =>
  readFileSync(resolve(repositoryRoot, ".github/workflows", name), "utf8");
const ciWorkflow = readWorkflow("ci.yml");
const count = (workflow, value) => workflow.split(value).length - 1;
const jobBlock = (workflow, jobId) => {
  const start = workflow.indexOf(`\n  ${jobId}:\n`);
  assert.notEqual(start, -1, `workflow is missing job ${jobId}`);
  const body = workflow.slice(start + 1);
  const headerLength = `  ${jobId}:\n`.length;
  const nextJob = body.slice(headerLength).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return nextJob === -1 ? body : body.slice(0, headerLength + nextJob);
};

assert.match(ciWorkflow, /^ {2}pull_request_target:\n {4}branches: \[main\]$/m);
assert.doesNotMatch(ciWorkflow, /^ {2}pull_request:\s*$/m);
assert.match(ciWorkflow, /^permissions:\n {2}contents: read$/m);
assert.equal(count(ciWorkflow, "GITHUB_READ_TOKEN: ${{ github.token }}"), 1);
assert.doesNotMatch(ciWorkflow, /secrets\./);

const sourceJob = jobBlock(ciWorkflow, "prepare-source");
assert.match(sourceJob, /runs-on: ubuntu-latest/);
assert.match(sourceJob, /permissions:\n {6}contents: read/);
assert.match(sourceJob, /uses: actions\/checkout@[0-9a-f]{40}/);
assert.match(sourceJob, /format\('refs\/pull\/\{0\}\/head', github\.event\.pull_request\.number\)/);
assert.match(sourceJob, /fetch-depth: 2\b/);
assert.match(sourceJob, /persist-credentials: false/);
assert.match(sourceJob, /actions\/upload-artifact@[0-9a-f]{40}/);
assert.match(sourceJob, /retention-days: 1/);
assert.match(sourceJob, /test "\$\(git rev-parse HEAD\)" = "\$expected_sha"/);
assert.match(sourceJob, /git cat-file -e "\$\{fixture_sha\}\^\{commit\}"/);
assert.match(sourceJob, /unset GITHUB_READ_TOKEN/);
assert.doesNotMatch(sourceJob, /uses: \.\/\.github\/|bun run|pytest|npm test/);
assert.doesNotMatch(sourceJob, /actions\/checkout@[0-9a-f]{40}[\s\S]*?persist-credentials: true/);

for (const jobName of ["quality", "navigation"]) {
  const job = jobBlock(ciWorkflow, jobName);
  assert.match(job, /runs-on: ubuntu-latest/);
  assert.match(job, /permissions: \{\}/);
  assert.match(job, /actions\/download-artifact@[0-9a-f]{40}/);
  assert.match(job, /tar -xzf "\$RUNNER_TEMP\/ci-source\/ci-source\.tar\.gz"/);
  assert.match(job, /test "\$\(git rev-parse HEAD\)" = "\$EXPECTED_SOURCE_SHA"/);
  assert.doesNotMatch(job, /github\.token|GITHUB_READ_TOKEN|secrets\.|self-hosted/);
}

assert.match(
  readFileSync(resolve(repositoryRoot, "scripts/run-e2e-tests.sh"), "utf8"),
  /mkdir -p "\$repo_dir\/\.test-artifacts\/integration"\s+compose_build test-migrate/,
);
assert.doesNotMatch(ciWorkflow, /runs-on: \[self-hosted/);

const mainDispatchGuard =
  "if: github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'";
for (const [workflowName, jobs] of [
  ["release-gate.yml", 4],
  ["quarantine.yml", 1],
  ["navigation-stability.yml", 1],
]) {
  const workflow = readWorkflow(workflowName);
  assert.equal(
    count(workflow, mainDispatchGuard),
    jobs,
    `${workflowName} must keep non-main manual dispatches off persistent CI runners`,
  );
}

const releaseGate = readWorkflow("release-gate.yml");
for (const jobName of ["quality", "coverage", "blocking-e2e", "blocking-e2e-responsive"]) {
  const job = jobBlock(releaseGate, jobName);
  assert.match(job, /runs-on: ubuntu-24\.04/);
  assert.match(job, /uses: actions\/checkout@[0-9a-f]{40}/);
  assert.match(job, /persist-credentials: false/);
  assert.match(job, /test "\$\(git rev-parse HEAD\)" = "\$\{GITHUB_SHA\}"/);
  assert.doesNotMatch(job, /self-hosted|x-access-token:.*github\.token|secrets\./);
}
assert.equal(count(releaseGate, "runs-on: ubuntu-24.04"), 4);

const cdWorkflow = readWorkflow("cd.yml");
assert.match(
  cdWorkflow,
  /github\.event_name == 'workflow_dispatch' &&\s+github\.ref == 'refs\/heads\/main'/,
  "manual production deployment must not schedule on a non-main workflow definition",
);
const deployJob = jobBlock(cdWorkflow, "deploy");
assert.match(deployJob, /runs-on: ubuntu-24\.04/);
assert.match(deployJob, /environment:\n\s+name: Production/);
assert.match(deployJob, /DEPLOY_HOST: \$\{\{ vars\.DEPLOY_HOST \}\}/);
assert.match(deployJob, /secrets\.DEPLOY_SSH_PRIVATE_KEY/);
assert.match(deployJob, /secrets\.DEPLOY_SSH_KNOWN_HOSTS/);
assert.match(deployJob, /persist-credentials: false/);
assert.doesNotMatch(deployJob, /secrets\.DEPLOY_HOST|runs-on: \[self-hosted/);
assert.match(deployJob, /ssh-keygen -F "\$DEPLOY_HOST"/);
assert.match(deployJob, /- name: Remove temporary SSH credentials\n\s+if: always\(\)/);
const deployScript = readFileSync(
  resolve(repositoryRoot, "infra/github-runners/deploy-commit"),
  "utf8",
);
assert.match(deployScript, /StrictHostKeyChecking=yes/);
assert.match(deployScript, /remote_host="\$DEPLOY_HOST"/);
assert.doesNotMatch(deployScript, /host\.docker\.internal/);

const incidentWorkflow = readWorkflow("incident-remediation.yml");
assert.match(
  incidentWorkflow,
  /github\.event\.repository\.private == true/,
  "the incident bridge must remain disabled for public issue intake",
);

const dependabot = readFileSync(resolve(repositoryRoot, ".github/dependabot.yml"), "utf8");
assert.match(dependabot, /package-ecosystem: "bun"/);
assert.doesNotMatch(dependabot, /package-ecosystem: "npm"/);

console.log("Public pull-request CI runner boundary checks passed.");
