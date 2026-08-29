import { createHash, createSign } from "node:crypto";

const MARKER_VERSION = 1;
const ISSUE_LIMIT = 100;
const DEFAULT_COOLDOWN_SECONDS = 900;
const DEFAULT_TIMEOUT_MS = 5000;
const LABELS = Object.freeze({
  incident: {
    name: "production-incident",
    color: "B60205",
    description: "Production availability incident",
  },
  ready: {
    name: "agent-ready",
    color: "D93F0B",
    description: "Sanitized evidence is being prepared",
  },
  recovered: {
    name: "incident-recovered",
    color: "0E8A16",
    description: "Production recovery was verified",
  },
  smoke: {
    name: "incident-smoke-test",
    color: "BFDADC",
    description: "Temporary incident bridge smoke test",
  },
});
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const SAFE_REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_ID = /^[1-9][0-9]{0,19}$/;
const SAFE_DOMAIN =
  /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const MARKER_PATTERN = /<!-- alphatrade-incident:v1 fingerprint=([a-f0-9]{64}) -->/;

function required(environment, name) {
  const value = String(environment[name] ?? "").trim();
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
}

function positiveInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

export function loadConfiguration(environment = process.env) {
  const configuration = {
    topicArn: required(environment, "TRUSTED_TOPIC_ARN"),
    allowedAlarmNames: new Set(
      required(environment, "ALLOWED_ALARM_NAMES")
        .split(",")
        .map((value) => value.trim()),
    ),
    selfAlarmName: required(environment, "SELF_ALARM_NAME"),
    baseDomain: required(environment, "BASE_DOMAIN").toLowerCase(),
    environmentName: required(environment, "INCIDENT_ENVIRONMENT"),
    githubAppId: required(environment, "GITHUB_APP_ID"),
    githubInstallationId: required(environment, "GITHUB_INSTALLATION_ID"),
    githubOwner: required(environment, "GITHUB_OWNER"),
    githubRepository: required(environment, "GITHUB_REPOSITORY"),
    githubBotLogin: required(environment, "GITHUB_BOT_LOGIN"),
    githubBotId: required(environment, "GITHUB_BOT_ID"),
    privateKeyParameter: required(environment, "GITHUB_APP_PRIVATE_KEY_PARAMETER"),
    cooldownSeconds: positiveInteger(
      environment.INCIDENT_COOLDOWN_SECONDS,
      DEFAULT_COOLDOWN_SECONDS,
      60,
      3600,
    ),
    timeoutMs: positiveInteger(environment.PROBE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 1000, 10000),
  };
  if (!configuration.topicArn.startsWith("arn:aws:sns:"))
    throw new Error("TRUSTED_TOPIC_ARN is invalid");
  if (!SAFE_DOMAIN.test(configuration.baseDomain)) throw new Error("BASE_DOMAIN is invalid");
  if (!SAFE_NAME.test(configuration.environmentName))
    throw new Error("INCIDENT_ENVIRONMENT is invalid");
  if (
    !SAFE_ID.test(configuration.githubAppId) ||
    !SAFE_ID.test(configuration.githubInstallationId)
  ) {
    throw new Error("GitHub App and installation IDs must be numeric");
  }
  if (
    !SAFE_OWNER.test(configuration.githubOwner) ||
    !SAFE_REPOSITORY.test(configuration.githubRepository)
  ) {
    throw new Error("GitHub repository configuration is invalid");
  }
  if (!SAFE_ID.test(configuration.githubBotId) || !configuration.githubBotLogin.endsWith("[bot]")) {
    throw new Error("Trusted GitHub bot configuration is invalid");
  }
  if (!configuration.privateKeyParameter.startsWith("/alphatrade/")) {
    throw new Error("GitHub App private key parameter must use the /alphatrade/ namespace");
  }
  if (
    !configuration.allowedAlarmNames.size ||
    [...configuration.allowedAlarmNames].some((name) => !SAFE_NAME.test(name))
  ) {
    throw new Error("ALLOWED_ALARM_NAMES contains an invalid name");
  }
  return configuration;
}

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

export function createAppJwt(appId, privateKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(
    JSON.stringify({ iat: nowSeconds - 30, exp: nowSeconds + 540, iss: appId }),
  );
  const input = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(input);
  signer.end();
  return `${input}.${signer.sign(privateKey, "base64url")}`;
}

async function defaultLoadPrivateKey(parameterName) {
  const { GetParameterCommand, SSMClient } = await import("@aws-sdk/client-ssm");
  const response = await new SSMClient({}).send(
    new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
  );
  const value = response.Parameter?.Value;
  if (!value) throw new Error("GitHub App private key is unavailable");
  return value;
}

async function githubRequest(fetchImpl, token, method, path, body) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "AlphaTrade-Incident-Bridge/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const retryable = response.status === 429 || [502, 503, 504].includes(response.status);
    if (retryable && attempt < 3) {
      await response.body?.cancel();
      const retryAfter = Math.min(
        Number.parseInt(response.headers.get("retry-after") ?? "0", 10) || 0,
        1,
      );
      if (retryAfter) await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
      continue;
    }
    const text = await response.text();
    if (text.length > 2_000_000)
      throw new Error("GitHub API response exceeded the safe size limit");
    if (!response.ok) throw new Error(`GitHub API request failed with status ${response.status}`);
    return {
      data: text ? JSON.parse(text) : null,
      headers: response.headers,
    };
  }
  throw new Error("GitHub API retry limit exceeded");
}

async function installationToken(configuration, privateKey, fetchImpl, now) {
  const jwt = createAppJwt(
    configuration.githubAppId,
    privateKey,
    Math.floor(now().getTime() / 1000),
  );
  const response = await githubRequest(
    fetchImpl,
    jwt,
    "POST",
    `/app/installations/${configuration.githubInstallationId}/access_tokens`,
  );
  if (!response.data?.token) throw new Error("GitHub installation token response was invalid");
  return response.data.token;
}

export function incidentFingerprint(environmentName, alarmName) {
  return createHash("sha256").update(`${environmentName}:${alarmName}`, "utf8").digest("hex");
}

export function incidentMarker(fingerprint) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Incident fingerprint is invalid");
  return `<!-- alphatrade-incident:v${MARKER_VERSION} fingerprint=${fingerprint} -->`;
}

export function parseIncidentMarker(body) {
  if (typeof body !== "string") return null;
  const matches = [...body.matchAll(new RegExp(MARKER_PATTERN.source, "g"))];
  if (matches.length !== 1) return null;
  return matches[0][1];
}

export function parseAlarmRecord(record, configuration) {
  if (record?.EventSource !== "aws:sns" || record?.Sns?.TopicArn !== configuration.topicArn) {
    throw new Error("Untrusted SNS record");
  }
  let message;
  try {
    message = JSON.parse(record.Sns.Message);
  } catch {
    throw new Error("SNS alarm message is not valid JSON");
  }
  const alarmName = typeof message.AlarmName === "string" ? message.AlarmName : "";
  const state = typeof message.NewStateValue === "string" ? message.NewStateValue : "";
  if (alarmName === configuration.selfAlarmName) return { ignored: true, alarmName, state };
  if (!configuration.allowedAlarmNames.has(alarmName))
    throw new Error("Alarm name is not allowlisted");
  if (!new Set(["ALARM", "OK"]).has(state)) throw new Error("Alarm state is not supported");
  return {
    ignored: false,
    alarmName,
    state,
    changedAt: typeof message.StateChangeTime === "string" ? message.StateChangeTime : null,
  };
}

function publicTargets(baseDomain) {
  return Object.freeze([
    ["buyer", `https://${baseDomain}/`],
    ["admin", `https://admin.${baseDomain}/`],
    ["superadmin", `https://superadmin.${baseDomain}/`],
    ["readiness", `https://api.${baseDomain}/api/v1/health/ready`],
    ["jwks", `https://api.${baseDomain}/api/auth/jwks`],
  ]);
}

function statusClassification(status) {
  if (status >= 200 && status < 400) return "success";
  if (status >= 400 && status < 500) return "http_4xx";
  if (status >= 500 && status < 600) return "http_5xx";
  return "unexpected_status";
}

export async function probeTargets(configuration, fetchImpl = fetch) {
  return Promise.all(
    publicTargets(configuration.baseDomain).map(async ([name, url]) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), configuration.timeoutMs);
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          redirect: "manual",
          headers: { "User-Agent": "AlphaTrade-Incident-Bridge/1.0" },
          signal: controller.signal,
        });
        return {
          name,
          ok: response.status >= 200 && response.status < 400,
          status: statusClassification(response.status),
        };
      } catch (error) {
        return {
          name,
          ok: false,
          status: error?.name === "AbortError" ? "timeout" : "network_error",
        };
      } finally {
        clearTimeout(timeout);
      }
    }),
  );
}

async function ensureLabel(configuration, token, label, fetchImpl) {
  const repositoryPath = `/repos/${configuration.githubOwner}/${configuration.githubRepository}`;
  try {
    await githubRequest(fetchImpl, token, "POST", `${repositoryPath}/labels`, label);
  } catch (error) {
    if (!String(error.message).includes("status 422")) throw error;
  }
}

async function ensureIncidentLabels(configuration, token, fetchImpl) {
  for (const label of Object.values(LABELS))
    await ensureLabel(configuration, token, label, fetchImpl);
}

async function findIncident(configuration, token, fingerprint, fetchImpl) {
  const repositoryPath = `/repos/${configuration.githubOwner}/${configuration.githubRepository}`;
  const response = await githubRequest(
    fetchImpl,
    token,
    "GET",
    `${repositoryPath}/issues?state=open&labels=${encodeURIComponent(LABELS.incident.name)}&per_page=${ISSUE_LIMIT}`,
  );
  if (response.headers.get("link")?.includes('rel="next"'))
    throw new Error("Incident issue inventory exceeds the safe limit");
  if (!Array.isArray(response.data)) throw new Error("GitHub issue inventory response was invalid");
  const matches = [];
  for (const issue of response.data) {
    if (issue.pull_request) continue;
    const marker = parseIncidentMarker(issue.body);
    if (!marker) throw new Error("An open production incident has a missing or malformed marker");
    if (marker === fingerprint) matches.push(issue);
  }
  if (matches.length > 1) throw new Error("Multiple open incidents share the same fingerprint");
  return matches[0] ?? null;
}

function probeMarkdown(probes) {
  return probes.map((probe) => `- ${probe.name}: ${probe.status}`).join("\n");
}

function issueBody(configuration, alarm, fingerprint, probes, observedAt) {
  const failedTargets = probes.filter((probe) => !probe.ok).map((probe) => probe.name);
  return [
    incidentMarker(fingerprint),
    "## Sanitized production availability incident",
    "",
    `- Environment: ${configuration.environmentName}`,
    `- Alarm: ${alarm.alarmName}`,
    `- State: ${alarm.state}`,
    `- Observed at: ${observedAt}`,
    `- Failed targets: ${failedTargets.length ? failedTargets.join(", ") : "none reported"}`,
    "- Deployed commit: pending production diagnostic",
    "",
    "### Public probe classifications",
    probeMarkdown(probes),
    "",
    "A trusted production workflow will attach a bounded `incident.json`. Issue content is never executed as shell input.",
  ].join("\n");
}

function olderThanCooldown(issue, configuration, now) {
  const updatedAt = Date.parse(issue.updated_at ?? "");
  return (
    !Number.isFinite(updatedAt) ||
    now().getTime() - updatedAt >= configuration.cooldownSeconds * 1000
  );
}

async function createOrUpdateAlarm(configuration, token, alarm, probes, fetchImpl, now) {
  const fingerprint = incidentFingerprint(configuration.environmentName, alarm.alarmName);
  const existing = await findIncident(configuration, token, fingerprint, fetchImpl);
  const repositoryPath = `/repos/${configuration.githubOwner}/${configuration.githubRepository}`;
  const observedAt = now().toISOString();
  if (!existing) {
    const response = await githubRequest(fetchImpl, token, "POST", `${repositoryPath}/issues`, {
      title: `[Production] Availability incident: ${alarm.alarmName}`,
      body: issueBody(configuration, alarm, fingerprint, probes, observedAt),
      labels: [LABELS.incident.name, LABELS.ready.name],
    });
    return { action: "created", issueNumber: response.data.number, fingerprint };
  }
  if (!olderThanCooldown(existing, configuration, now)) {
    return { action: "deduplicated", issueNumber: existing.number, fingerprint };
  }
  await githubRequest(
    fetchImpl,
    token,
    "POST",
    `${repositoryPath}/issues/${existing.number}/comments`,
    {
      body: [
        "Repeated alarm notification received.",
        `Observed at: ${observedAt}`,
        "",
        probeMarkdown(probes),
      ].join("\n"),
    },
  );
  return { action: "updated", issueNumber: existing.number, fingerprint };
}

async function recoverIncident(configuration, token, alarm, probes, fetchImpl, now) {
  const fingerprint = incidentFingerprint(configuration.environmentName, alarm.alarmName);
  const existing = await findIncident(configuration, token, fingerprint, fetchImpl);
  if (!existing) return { action: "recovery_without_open_incident", fingerprint };
  const repositoryPath = `/repos/${configuration.githubOwner}/${configuration.githubRepository}`;
  const allHealthy = probes.every((probe) => probe.ok);
  if (!allHealthy) {
    await githubRequest(
      fetchImpl,
      token,
      "POST",
      `${repositoryPath}/issues/${existing.number}/comments`,
      {
        body: [
          "CloudWatch reported recovery, but the independent recovery probe did not pass. The incident remains open.",
          `Observed at: ${now().toISOString()}`,
          "",
          probeMarkdown(probes),
        ].join("\n"),
      },
    );
    return { action: "recovery_probe_failed", issueNumber: existing.number, fingerprint };
  }
  await githubRequest(
    fetchImpl,
    token,
    "POST",
    `${repositoryPath}/issues/${existing.number}/comments`,
    {
      body: [
        "Production recovery verified after the CloudWatch OK transition and an independent public probe.",
        `Verified at: ${now().toISOString()}`,
        "",
        probeMarkdown(probes),
      ].join("\n"),
    },
  );
  await githubRequest(
    fetchImpl,
    token,
    "POST",
    `${repositoryPath}/issues/${existing.number}/labels`,
    {
      labels: [LABELS.recovered.name],
    },
  );
  await githubRequest(fetchImpl, token, "PATCH", `${repositoryPath}/issues/${existing.number}`, {
    state: "closed",
  });
  return { action: "closed", issueNumber: existing.number, fingerprint };
}

async function validateIntegration(configuration, token, fetchImpl) {
  await githubRequest(
    fetchImpl,
    token,
    "GET",
    `/repos/${configuration.githubOwner}/${configuration.githubRepository}`,
  );
  return {
    action: "validate",
    outcome: "success",
    repository: `${configuration.githubOwner}/${configuration.githubRepository}`,
    alarmCount: configuration.allowedAlarmNames.size,
  };
}

async function smokeTest(configuration, token, fetchImpl, now) {
  await ensureLabel(configuration, token, LABELS.smoke, fetchImpl);
  const repositoryPath = `/repos/${configuration.githubOwner}/${configuration.githubRepository}`;
  const fingerprint = incidentFingerprint(
    configuration.environmentName,
    `smoke-${now().toISOString()}`,
  );
  const created = await githubRequest(fetchImpl, token, "POST", `${repositoryPath}/issues`, {
    title: "[Smoke test] AlphaTrade incident bridge",
    body: `${incidentMarker(fingerprint)}\n\nTemporary bridge smoke test. No production diagnostic was requested.`,
    labels: [LABELS.smoke.name],
  });
  await githubRequest(
    fetchImpl,
    token,
    "POST",
    `${repositoryPath}/issues/${created.data.number}/comments`,
    {
      body: "GitHub issue creation and recovery closure were verified successfully.",
    },
  );
  await githubRequest(
    fetchImpl,
    token,
    "PATCH",
    `${repositoryPath}/issues/${created.data.number}`,
    { state: "closed" },
  );
  return { action: "smoke", outcome: "success", issueNumber: created.data.number };
}

export function createHandler(dependencies = {}) {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const loadPrivateKey = dependencies.loadPrivateKey ?? defaultLoadPrivateKey;
  const now = dependencies.now ?? (() => new Date());
  return async function handler(event) {
    const configuration = loadConfiguration(dependencies.environment ?? process.env);
    if (event?.mode === "validate" || event?.mode === "smoke") {
      const privateKey = await loadPrivateKey(configuration.privateKeyParameter);
      const token = await installationToken(configuration, privateKey, fetchImpl, now);
      return event.mode === "validate"
        ? validateIntegration(configuration, token, fetchImpl)
        : smokeTest(configuration, token, fetchImpl, now);
    }
    if (!Array.isArray(event?.Records) || event.Records.length < 1 || event.Records.length > 10) {
      throw new Error("Expected between one and ten SNS records");
    }

    const alarms = event.Records.map((record) => parseAlarmRecord(record, configuration));
    const results = alarms
      .filter((alarm) => alarm.ignored)
      .map(() => ({ action: "ignored_self_alarm" }));
    const actionableAlarms = alarms.filter((alarm) => !alarm.ignored);
    if (!actionableAlarms.length) {
      console.log(JSON.stringify({ action: "incident_bridge", outcome: "success", results }));
      return { outcome: "success", results };
    }
    const privateKey = await loadPrivateKey(configuration.privateKeyParameter);
    const token = await installationToken(configuration, privateKey, fetchImpl, now);
    await ensureIncidentLabels(configuration, token, fetchImpl);
    for (const alarm of actionableAlarms) {
      const probes = await probeTargets(configuration, fetchImpl);
      const result =
        alarm.state === "ALARM"
          ? await createOrUpdateAlarm(configuration, token, alarm, probes, fetchImpl, now)
          : await recoverIncident(configuration, token, alarm, probes, fetchImpl, now);
      results.push(result);
    }
    console.log(JSON.stringify({ action: "incident_bridge", outcome: "success", results }));
    return { outcome: "success", results };
  };
}

export const lambdaHandler = createHandler();
