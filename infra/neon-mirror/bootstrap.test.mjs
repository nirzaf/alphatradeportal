import assert from "node:assert/strict";
import test from "node:test";
import {
  identifier,
  publisherConnection,
  schemaSql,
  verifyEndpoint,
  verifyLogging,
} from "./bootstrap.mjs";

const config = {
  publisherHost: "catalog.example.test",
  publisherAddress: "203.0.113.19",
  publisherPort: 55433,
  sourceDatabase: "catalog",
  publisherRole: "mirror_publisher",
  subscription: "catalog_mirror",
  targetHost: "ep-example.aws.neon.tech",
  endpointId: "ep-example",
  branchId: "br-example",
  projectId: "project-example",
};

test("publisher requires verified TLS, channel binding and separate numeric destination", () => {
  const value = publisherConnection(config, "A".repeat(64));
  assert.equal(
    value,
    "host='catalog.example.test' hostaddr='203.0.113.19' port='55433' dbname='catalog' user='mirror_publisher' password='" +
      "A".repeat(64) +
      "' sslmode='verify-full' sslrootcert='system' channel_binding='require' connect_timeout='15' application_name='catalog_mirror' options='-crow_security=off'",
  );
});

for (const bad of ["name;DROP ROLE admin", "name with space", "name\nnext", "", "A".repeat(64)]) {
  test(`rejects unsafe SQL identifier of length ${bad.length}`, () =>
    assert.throws(() => identifier(bad)));
}

for (const [key, value] of [
  ["publisherHost", "example.test password=unsafe"],
  ["publisherAddress", "example.test"],
  ["publisherPort", 65536],
]) {
  test(`rejects invalid publisher ${key}`, () =>
    assert.throws(() => publisherConnection({ ...config, [key]: value }, "A".repeat(64))));
}

test("publisher rejects arbitrary passwords rather than escaping them into an unexpected control format", () => {
  assert.throws(() => publisherConnection(config, "short"));
  assert.throws(() => publisherConnection(config, "A'".repeat(32)));
});

test("schema import strips only PostgreSQL 18 restrict markers", () => {
  assert.equal(
    schemaSql("\\restrict ABC123\nCREATE TABLE demo(id int);\n\\unrestrict ABC123"),
    "CREATE TABLE demo(id int);",
  );
  assert.throws(() => schemaSql("\\connect another_database\nCREATE TABLE demo(id int);"));
  assert.throws(() => schemaSql("\\! dangerous-command"));
});

const safeLogging = [
  { name: "log_statement", setting: "none" },
  { name: "log_min_duration_statement", setting: "-1" },
  { name: "log_parameter_max_length_on_error", setting: "0" },
  { name: "pg_stat_statements.track", setting: "top" },
];
test("bootstrap requires parameter-safe SQL logging before processing credentials", () => {
  assert.doesNotThrow(() => verifyLogging(safeLogging));
  for (const key of safeLogging.map((row) => row.name)) {
    assert.throws(() =>
      verifyLogging(
        safeLogging.map((row) => (row.name === key ? { ...row, setting: "unsafe" } : row)),
      ),
    );
  }
  assert.throws(() => verifyLogging([]));
});

test("credential lookup is pinned to the existing endpoint, project and branch", () => {
  const endpoint = {
    id: config.endpointId,
    branch_id: config.branchId,
    project_id: config.projectId,
    host: config.targetHost,
  };
  assert.doesNotThrow(() => verifyEndpoint(config, [endpoint]));
  assert.throws(() => verifyEndpoint(config, []));
  for (const key of ["id", "branch_id", "project_id", "host"]) {
    assert.throws(() => verifyEndpoint(config, [{ ...endpoint, [key]: "unrelated" }]));
  }
  assert.throws(() =>
    verifyEndpoint({ ...config, targetHost: "ep-example-pooler.aws.neon.tech" }, [
      { ...endpoint, host: "ep-example-pooler.aws.neon.tech" },
    ]),
  );
});
