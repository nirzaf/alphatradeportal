#!/usr/bin/env node
// One-time administrative bootstrap. Scheduled copies never use this CLI session.
import { execFileSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../auth-service/package.json", import.meta.url));
const { Client } = require("pg");

export function identifier(value) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(value ?? "")) throw new Error("invalid_identifier");
  return `"${value}"`;
}

export function publisherConnection(config, password) {
  const values = {
    host: config.publisherHost,
    hostaddr: config.publisherAddress,
    port: String(config.publisherPort),
    dbname: config.sourceDatabase,
    user: config.publisherRole,
    password,
    sslmode: "verify-full",
    sslrootcert: "system",
    channel_binding: "require",
    connect_timeout: "15",
    application_name: config.subscription,
    options: "-crow_security=off",
  };
  if (
    !/^[A-Za-z0-9.-]+$/.test(values.host ?? "") ||
    !/^[0-9.]+$/.test(values.hostaddr ?? "") ||
    !/^\d{1,5}$/.test(values.port) ||
    Number(values.port) < 1 ||
    Number(values.port) > 65535 ||
    !/^[A-Za-z0-9_-]{64}$/.test(password)
  ) {
    throw new Error("invalid_publisher_identity");
  }
  return Object.entries(values)
    .map(
      ([key, value]) => `${key}='${String(value).replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`,
    )
    .join(" ");
}

export function verifyEndpoint(config, endpoints) {
  const endpoint = endpoints.find((item) => item.id === config.endpointId);
  if (
    !endpoint ||
    endpoint.branch_id !== config.branchId ||
    endpoint.host !== config.targetHost ||
    endpoint.project_id !== config.projectId ||
    config.targetHost.includes("-pooler.")
  ) {
    throw new Error("neon_endpoint_identity_mismatch");
  }
}

export function schemaSql(dump) {
  const lines = dump.split("\n").filter((line) => !/^\\(?:un)?restrict [a-zA-Z0-9]+$/.test(line));
  if (lines.some((line) => /^\s*\\/.test(line))) throw new Error("unexpected_dump_metacommand");
  return lines.join("\n");
}

export function verifyLogging(rows) {
  const settings = Object.fromEntries(rows.map(({ name, setting }) => [name, setting]));
  const expected = {
    log_statement: "none",
    log_min_duration_statement: "-1",
    log_parameter_max_length_on_error: "0",
    "pg_stat_statements.track": "top",
  };
  if (Object.entries(expected).some(([key, value]) => settings[key] !== value)) {
    throw new Error("bootstrap_requires_safe_parameter_logging");
  }
}

function privateFile(filename) {
  const info = fs.lstatSync(filename);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    (info.mode & 0o777) !== 0o600 ||
    info.uid !== process.getuid()
  ) {
    throw new Error("bootstrap_file_must_be_private_and_owned");
  }
  return fs.readFileSync(filename, "utf8");
}

function writePassword(filename) {
  const value = randomBytes(48).toString("base64url");
  fs.writeFileSync(filename, `${value}\n`, { mode: 0o600, flag: "wx" });
  return value;
}

export const ROLE_HELPER = `
CREATE FUNCTION pg_temp.atc_create_mirror_role(role_name text, role_password text)
RETURNS void LANGUAGE plpgsql AS $body$
BEGIN
  EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', role_name, role_password);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'mirror_role_bootstrap_failed' USING ERRCODE='P0001';
END
$body$;`;

export const SUBSCRIPTION_HELPER = `
CREATE FUNCTION pg_temp.atc_create_mirror_subscription(sub_name text, source_connection text, pub_name text, slot_name text)
RETURNS void LANGUAGE plpgsql AS $body$
BEGIN
  EXECUTE format('CREATE SUBSCRIPTION %I CONNECTION %L PUBLICATION %I WITH (connect=false,create_slot=false,enabled=false,copy_data=false,streaming=off,disable_on_error=true,slot_name=%L)', sub_name, source_connection, pub_name, slot_name);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'mirror_subscription_bootstrap_failed' USING ERRCODE='P0001';
END
$body$;`;

// Never disclose the subscription password to the scheduled account. Require
// the complete canonical format, so duplicate/extra options cannot evade checks.
export const IDENTITY_HELPER = String.raw`
CREATE SCHEMA neon_mirror_control;
REVOKE ALL ON SCHEMA neon_mirror_control FROM PUBLIC;
CREATE FUNCTION neon_mirror_control.subscription_identity(sub_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE connection_info text; fields text[];
BEGIN
  SELECT s.subconninfo INTO connection_info FROM pg_catalog.pg_subscription s
  WHERE s.subname=sub_name
    AND s.subdbid=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND s.subowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=session_user);
  IF connection_info IS NULL THEN RETURN NULL; END IF;
  fields := regexp_match(connection_info,
    '^host=''([A-Za-z0-9.-]+)'' hostaddr=''([0-9.]+)'' port=''([0-9]{1,5})'' dbname=''([a-z_][a-z0-9_]*)'' user=''([a-z_][a-z0-9_]*)'' password=''[A-Za-z0-9_-]{64}'' sslmode=''(verify-full)'' sslrootcert=''(system)'' channel_binding=''(require)'' connect_timeout=''(15)'' application_name=''([a-z_][a-z0-9_]*)'' options=''(-crow_security=off)''$');
  IF fields IS NULL THEN RETURN jsonb_build_object('valid',false); END IF;
  RETURN jsonb_build_object('valid',true,'host',fields[1],'hostaddr',fields[2],
    'port',fields[3],'dbname',fields[4],'user',fields[5],'sslmode',fields[6],
    'sslrootcert',fields[7],'channel_binding',fields[8],'connect_timeout',fields[9],
    'application_name',fields[10],'options',fields[11]);
END
$body$;
REVOKE ALL ON FUNCTION neon_mirror_control.subscription_identity(text) FROM PUBLIC;`;

export async function bootstrap(config, adminPassword) {
  for (const key of [
    "database",
    "adminRole",
    "targetRole",
    "publisherRole",
    "sourceDatabase",
    "subscription",
    "publication",
    "slot",
  ]) {
    identifier(config[key]);
  }
  if (config.database === "neondb" || config.targetRole === config.adminRole) {
    throw new Error("isolated_database_and_role_required");
  }
  const dump = privateFile(config.schemaFile);
  if (createHash("sha256").update(dump).digest("hex") !== config.schemaSha256) {
    throw new Error("schema_dump_checksum_mismatch");
  }
  const sourcePassword = privateFile(config.publisherPasswordFile).trim();
  const client = new Client({
    host: config.targetHost,
    port: config.targetPort ?? 5432,
    database: config.database,
    user: config.adminRole,
    password: adminPassword,
    ssl: { rejectUnauthorized: true, ...(config.caFile ? { ca: privateFile(config.caFile) } : {}) },
    enableChannelBinding: true,
    connectionTimeoutMillis: 15000,
    application_name: "alphatrade-mirror-bootstrap",
  });
  let mechanism;
  try {
    const connecting = client.connect();
    client.connection.on("authenticationSASL", () => {
      mechanism = client.saslSession?.mechanism;
    });
    await connecting;
    if (
      !client.connection.stream.encrypted ||
      !client.connection.stream.authorized ||
      mechanism !== "SCRAM-SHA-256-PLUS"
    ) {
      throw new Error("verified_tls_and_channel_binding_required");
    }
    const identity = (
      await client.query("SELECT current_database() AS database, current_user AS role")
    ).rows[0];
    if (identity.database !== config.database || identity.role !== config.adminRole)
      throw new Error("target_identity_mismatch");
    verifyLogging(
      (
        await client.query(`SELECT name,setting FROM pg_settings WHERE name IN
      ('log_statement','log_min_duration_statement','log_parameter_max_length_on_error','pg_stat_statements.track')`)
      ).rows,
    );
    const existing = (
      await client.query(
        `SELECT
      (SELECT count(*)::int FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname !~ '^pg_toast') AS tables,
      (SELECT count(*)::int FROM pg_subscription WHERE subdbid=(SELECT oid FROM pg_database WHERE datname=current_database())) AS subscriptions,
      EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS role_exists`,
        [config.targetRole],
      )
    ).rows[0];
    if (existing.tables || existing.subscriptions || existing.role_exists)
      throw new Error("bootstrap_target_must_be_empty_and_role_new");
    const targetPassword = writePassword(config.targetPasswordFile);
    await client.query(ROLE_HELPER);
    await client.query("SELECT pg_temp.atc_create_mirror_role($1,$2)", [
      config.targetRole,
      targetPassword,
    ]);
    await client.query(`GRANT pg_create_subscription TO ${identifier(config.targetRole)}`);
    await client.query(`GRANT ${identifier(config.targetRole)} TO ${identifier(config.adminRole)}`);
    await client.query(
      `ALTER DATABASE ${identifier(config.database)} OWNER TO ${identifier(config.targetRole)}`,
    );
    await client.query(`REVOKE ALL ON DATABASE ${identifier(config.database)} FROM PUBLIC`);
    // Install only the source dump's extension declarations under the administrator.
    // Extension-owned relations are excluded from the runner's application catalog.
    const sql = schemaSql(dump);
    const extensionPattern = /^(?:CREATE EXTENSION IF NOT EXISTS|COMMENT ON EXTENSION) [^;]+;/gm;
    const extensionStatements = sql.match(extensionPattern) ?? [];
    for (const statement of extensionStatements) await client.query(statement);
    await client.query(`SET ROLE ${identifier(config.targetRole)}`);
    await client.query(sql.replace(extensionPattern, ""));
    await client.query("RESET ROLE");
    await client.query(SUBSCRIPTION_HELPER);
    await client.query(IDENTITY_HELPER);
    await client.query(
      `GRANT USAGE ON SCHEMA neon_mirror_control TO ${identifier(config.targetRole)}`,
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION neon_mirror_control.subscription_identity(text) TO ${identifier(config.targetRole)}`,
    );
    const temporarySchema = (
      await client.query("SELECT pg_my_temp_schema()::regnamespace::text AS name")
    ).rows[0].name;
    await client.query(
      `GRANT USAGE ON SCHEMA ${identifier(temporarySchema)} TO ${identifier(config.targetRole)}`,
    );
    await client.query(`SET ROLE ${identifier(config.targetRole)}`);
    // A pre-created source slot and connect=false keep the secret-bearing command
    // inside a parameterized function call. The separate activation step refreshes
    // the publication and validates the initial copy before scheduling catch-up.
    await client.query("SELECT pg_temp.atc_create_mirror_subscription($1,$2,$3,$4)", [
      config.subscription,
      publisherConnection(config, sourcePassword),
      config.publication,
      config.slot,
    ]);
    console.log(
      JSON.stringify({
        status: "prepared",
        database: config.database,
        role: config.targetRole,
        subscription: config.subscription,
        enabled: false,
        initialCopyRequired: true,
        publicationRefreshRequired: true,
      }),
    );
  } finally {
    await client.end();
  }
}

async function main() {
  const config = JSON.parse(privateFile(process.argv[2]));
  identifier(config.adminRole);
  for (const key of ["projectId", "branchId"]) {
    if (!/^[a-zA-Z0-9-]+$/.test(config[key] ?? "")) throw new Error("invalid_neon_identity");
  }
  let credential;
  try {
    const endpoints = JSON.parse(
      execFileSync(
        "npx",
        ["neon@8.11.0", "api", `/projects/${config.projectId}/endpoints`, "-o", "json"],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 30000,
          env: { ...process.env, CI: "true", BROWSER: "false" },
        },
      ),
    );
    verifyEndpoint(config, endpoints.endpoints);
    credential = JSON.parse(
      execFileSync(
        "npx",
        [
          "neon@8.11.0",
          "api",
          `/projects/${config.projectId}/branches/${config.branchId}/roles/${config.adminRole}/reveal_password`,
          "-o",
          "json",
        ],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 30000,
          env: { ...process.env, CI: "true", BROWSER: "false" },
        },
      ),
    );
  } catch {
    throw new Error("authenticated_neon_credential_lookup_failed");
  }
  if (typeof credential.password !== "string" || !credential.password)
    throw new Error("existing_role_credential_missing");
  await bootstrap(config, credential.password);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    // Driver/SQL errors can contain connection details. Preserve private evidence
    // through the operator, rather than echoing raw exception text to CI/journals.
    console.error(
      JSON.stringify({
        status: "failed",
        code: "mirror_bootstrap_failed",
        action: "inspect_target_before_retry",
      }),
    );
    process.exitCode = 1;
  });
}
