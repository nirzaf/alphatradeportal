import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import {
  createAppJwt,
  createHandler,
  incidentFingerprint,
  incidentMarker,
  loadConfiguration,
  parseAlarmRecord,
  parseIncidentMarker,
  probeTargets,
} from "./handler.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });

function environment(overrides = {}) {
  return {
    TRUSTED_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alphatrade-production-alerts",
    ALLOWED_ALARM_NAMES: "AlphaTrade-External-Health-Errors",
    SELF_ALARM_NAME: "AlphaTrade-Incident-Bridge-Errors",
    BASE_DOMAIN: "alphatradecentre.com",
    INCIDENT_ENVIRONMENT: "production",
    GITHUB_APP_ID: "12345",
    GITHUB_INSTALLATION_ID: "67890",
    GITHUB_OWNER: "nirzaf",
    GITHUB_REPOSITORY: "AlphaTradeBuyersPortal",
    GITHUB_BOT_LOGIN: "alphatrade-incidents[bot]",
    GITHUB_BOT_ID: "98765",
    GITHUB_APP_PRIVATE_KEY_PARAMETER:
      "/alphatrade/production/incident-bridge/github-app-private-key",
    INCIDENT_COOLDOWN_SECONDS: "900",
    PROBE_TIMEOUT_MS: "1000",
    ...overrides,
  };
}

function snsRecord(
  alarmName = "AlphaTrade-External-Health-Errors",
  state = "ALARM",
  topicArn = environment().TRUSTED_TOPIC_ARN,
) {
  return {
    EventSource: "aws:sns",
    Sns: {
      TopicArn: topicArn,
      Message: JSON.stringify({
        AlarmName: alarmName,
        NewStateValue: state,
        StateChangeTime: "2026-08-23T12:00:00.000Z",
        NewStateReason: "raw provider reason must not be copied",
      }),
    },
  };
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function installationTokenResponse() {
  return jsonResponse({ token: "installation-token" }, 201);
}

test("configuration rejects untrusted or malformed identifiers", () => {
  assert.throws(
    () => loadConfiguration(environment({ BASE_DOMAIN: "https://evil.example" })),
    /BASE_DOMAIN/,
  );
  assert.throws(() => loadConfiguration(environment({ GITHUB_APP_ID: "not-a-number" })), /numeric/);
  assert.throws(
    () => loadConfiguration(environment({ GITHUB_APP_PRIVATE_KEY_PARAMETER: "/other/key" })),
    /namespace/,
  );
});

test("App JWT is short-lived and does not contain the private key", () => {
  const token = createAppJwt("12345", privateKeyPem, 1_700_000_000);
  const [header, payload, signature] = token.split(".");
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).alg, "RS256");
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), {
    iat: 1_699_999_970,
    exp: 1_700_000_540,
    iss: "12345",
  });
  assert.ok(signature.length > 100);
  assert.ok(!token.includes("PRIVATE KEY"));
});

test("incident markers are strict and fingerprints ignore release-specific evidence", () => {
  const fingerprint = incidentFingerprint("production", "AlphaTrade-External-Health-Errors");
  const marker = incidentMarker(fingerprint);
  assert.equal(parseIncidentMarker(marker), fingerprint);
  assert.equal(parseIncidentMarker(`${marker}\n${marker}`), null);
  assert.equal(parseIncidentMarker("<!-- alphatrade-incident:v1 fingerprint=bad -->"), null);
});

test("SNS records require the exact topic, alarm, and supported state", () => {
  const configuration = loadConfiguration(environment());
  assert.equal(parseAlarmRecord(snsRecord(), configuration).state, "ALARM");
  assert.equal(
    parseAlarmRecord(snsRecord("AlphaTrade-Incident-Bridge-Errors"), configuration).ignored,
    true,
  );
  assert.throws(() => parseAlarmRecord(snsRecord("Unknown-Alarm"), configuration), /allowlisted/);
  assert.throws(
    () => parseAlarmRecord(snsRecord(undefined, "INSUFFICIENT_DATA"), configuration),
    /supported/,
  );
  assert.throws(
    () =>
      parseAlarmRecord(
        snsRecord(undefined, undefined, "arn:aws:sns:us-east-1:123:other"),
        configuration,
      ),
    /Untrusted/,
  );
});

test("public probes expose classifications without response content", async () => {
  const configuration = loadConfiguration(environment());
  const probes = await probeTargets(configuration, async (url) => {
    if (url.includes("/api/v1/health/ready")) return new Response("secret body", { status: 503 });
    return new Response("customer@example.test", { status: 200 });
  });
  assert.equal(probes.length, 5);
  assert.deepEqual(
    probes.find((probe) => probe.name === "readiness"),
    {
      name: "readiness",
      ok: false,
      status: "http_5xx",
    },
  );
  assert.ok(!JSON.stringify(probes).includes("secret body"));
  assert.ok(!JSON.stringify(probes).includes("customer@example.test"));
});

test("ALARM creates one sanitized agent-ready issue", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.includes("/access_tokens")) return installationTokenResponse();
    if (url.startsWith("https://api.github.com") && url.endsWith("/labels"))
      return jsonResponse({ name: "label" }, 201);
    if (url.includes("/issues?")) return jsonResponse([]);
    if (url.startsWith("https://api.github.com") && url.endsWith("/issues"))
      return jsonResponse({ number: 42 }, 201);
    if (url.includes("/api/v1/health/ready")) return new Response("ignored", { status: 503 });
    return new Response("ignored", { status: 200 });
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const result = await handler({ Records: [snsRecord()] });
  assert.equal(result.results[0].action, "created");
  assert.equal(result.results[0].issueNumber, 42);
  const createRequest = requests.find((request) => request.url.endsWith("/issues"));
  const body = JSON.parse(createRequest.options.body);
  assert.deepEqual(body.labels, ["production-incident", "agent-ready"]);
  assert.match(body.body, /Failed targets: readiness/);
  assert.ok(!body.body.includes("raw provider reason"));
});

test("duplicate ALARM is suppressed within the cooldown", async () => {
  const fingerprint = incidentFingerprint("production", "AlphaTrade-External-Health-Errors");
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.includes("/access_tokens")) return installationTokenResponse();
    if (url.endsWith("/labels")) return jsonResponse({ name: "label" }, 201);
    if (url.includes("/issues?"))
      return jsonResponse([
        {
          number: 42,
          body: incidentMarker(fingerprint),
          updated_at: "2026-08-23T11:55:00.000Z",
        },
      ]);
    if (!url.startsWith("https://api.github.com")) return new Response("ignored", { status: 503 });
    throw new Error(`Unexpected request ${url}`);
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const result = await handler({ Records: [snsRecord()] });
  assert.equal(result.results[0].action, "deduplicated");
  assert.ok(!requests.some((request) => request.url.includes("/comments")));
});

test("OK closes an incident only after every independent probe succeeds", async () => {
  const fingerprint = incidentFingerprint("production", "AlphaTrade-External-Health-Errors");
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.includes("/access_tokens")) return installationTokenResponse();
    if (url.endsWith("/labels")) return jsonResponse({ name: "label" }, 201);
    if (url.includes("/issues?"))
      return jsonResponse([
        {
          number: 42,
          body: incidentMarker(fingerprint),
          updated_at: "2026-08-23T10:00:00.000Z",
        },
      ]);
    if (url.includes("/comments")) return jsonResponse({ id: 1 }, 201);
    if (url.endsWith("/issues/42/labels"))
      return jsonResponse([{ name: "incident-recovered" }], 200);
    if (url.endsWith("/issues/42") && options.method === "PATCH")
      return jsonResponse({ number: 42, state: "closed" });
    if (!url.startsWith("https://api.github.com")) return new Response("ignored", { status: 200 });
    throw new Error(`Unexpected request ${url}`);
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const result = await handler({ Records: [snsRecord(undefined, "OK")] });
  assert.equal(result.results[0].action, "closed");
  assert.ok(
    requests.some(
      (request) => request.url.endsWith("/issues/42") && request.options.method === "PATCH",
    ),
  );
});

test("failed independent recovery probe leaves the incident open", async () => {
  const fingerprint = incidentFingerprint("production", "AlphaTrade-External-Health-Errors");
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.includes("/access_tokens")) return installationTokenResponse();
    if (url.endsWith("/labels")) return jsonResponse({ name: "label" }, 201);
    if (url.includes("/issues?"))
      return jsonResponse([
        {
          number: 42,
          body: incidentMarker(fingerprint),
          updated_at: "2026-08-23T10:00:00.000Z",
        },
      ]);
    if (url.includes("/comments")) return jsonResponse({ id: 1 }, 201);
    if (url.includes("/api/v1/health/ready")) return new Response("ignored", { status: 503 });
    if (!url.startsWith("https://api.github.com")) return new Response("ignored", { status: 200 });
    throw new Error(`Unexpected request ${url}`);
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const result = await handler({ Records: [snsRecord(undefined, "OK")] });
  assert.equal(result.results[0].action, "recovery_probe_failed");
  assert.ok(
    !requests.some(
      (request) => request.url.endsWith("/issues/42") && request.options.method === "PATCH",
    ),
  );
});

test("transient GitHub API failures retry within a fixed limit", async () => {
  let tokenAttempts = 0;
  const fetchImpl = async (url) => {
    if (url.includes("/access_tokens")) {
      tokenAttempts += 1;
      return tokenAttempts === 1
        ? jsonResponse({ message: "temporary" }, 503)
        : installationTokenResponse();
    }
    if (url === "https://api.github.com/repos/nirzaf/AlphaTradeBuyersPortal")
      return jsonResponse({ private: true });
    throw new Error(`Unexpected request ${url}`);
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const result = await handler({ mode: "validate" });
  assert.equal(result.outcome, "success");
  assert.equal(tokenAttempts, 2);
});

test("self alarm is ignored before secret or GitHub access", async () => {
  let loadedSecret = false;
  const handler = createHandler({
    environment: environment(),
    fetchImpl: async () => {
      throw new Error("network must not be used");
    },
    loadPrivateKey: async () => {
      loadedSecret = true;
      return privateKeyPem;
    },
  });
  const result = await handler({ Records: [snsRecord("AlphaTrade-Incident-Bridge-Errors")] });
  assert.equal(result.results[0].action, "ignored_self_alarm");
  assert.equal(loadedSecret, false);
});

test("malformed open incident markers fail closed", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("/access_tokens")) return installationTokenResponse();
    if (url.endsWith("/labels")) return jsonResponse({ name: "label" }, 201);
    if (url.includes("/issues?")) return jsonResponse([{ number: 42, body: "missing marker" }]);
    if (!url.startsWith("https://api.github.com")) return new Response("ignored", { status: 503 });
    throw new Error(`Unexpected request ${url}`);
  };
  const handler = createHandler({
    environment: environment(),
    fetchImpl,
    loadPrivateKey: async () => privateKeyPem,
  });
  await assert.rejects(() => handler({ Records: [snsRecord()] }), /malformed marker/);
});
