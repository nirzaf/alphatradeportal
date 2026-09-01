import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  extractExecutableTestIds,
  formatRequirementMatrix,
  validateNavigationRequirements,
} from "./check-navigation-requirements.mjs";

const temporaryRoots = [];

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), "alphatrade-navigation-requirements-"));
  temporaryRoots.push(root);
  return root;
}

function writeFixture(root, file, source) {
  const filePath = join(root, file);
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, source, "utf8");
}

function requirement(id, tiers = ["unit"]) {
  return [{ id, description: `Description for ${id}`, tiers }];
}

function evidence(files = {}) {
  return {
    static: files.static ?? [],
    unit: files.unit ?? [],
    e2e: files.e2e ?? [],
    ci: files.ci ?? [],
  };
}

afterEach(() => {
  while (temporaryRoots.length) rmSync(temporaryRoots.pop(), { recursive: true, force: true });
});

describe("navigation requirement traceability", () => {
  it("accepts a complete manifest and counts executable each and test.each titles", () => {
    const root = fixtureRoot();
    writeFixture(root, "static.test.mjs", 'it("NAV-TEST-001 static", () => {});');
    writeFixture(root, "unit.test.ts", 'it.each([1])("NAV-TEST-002 generated", () => {});');
    writeFixture(root, "e2e.spec.ts", 'test.each([1])("NAV-TEST-003 generated", () => {});');
    writeFixture(root, "ci.test.mjs", 'test("NAV-TEST-004 ci", () => {});');

    const result = validateNavigationRequirements({
      root,
      requirements: [
        ...requirement("NAV-TEST-001", ["static"]),
        ...requirement("NAV-TEST-002"),
        ...requirement("NAV-TEST-003", ["e2e"]),
        ...requirement("NAV-TEST-004", ["ci"]),
      ],
      evidence: evidence({
        static: ["static.test.mjs"],
        unit: ["unit.test.ts"],
        e2e: ["e2e.spec.ts"],
        ci: ["ci.test.mjs"],
      }),
    });

    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
  });

  it("rejects duplicate IDs, empty descriptions, and unsupported tiers", () => {
    const result = validateNavigationRequirements({
      root: fixtureRoot(),
      requirements: [
        { id: "NAV-TEST-010", description: "valid", tiers: ["unit"] },
        { id: "NAV-TEST-010", description: "", tiers: ["not-a-tier"] },
      ],
      evidence: evidence(),
    });

    assert.equal(result.ok, false);
    assert.match(result.errors.join("\n"), /duplicate requirement ID: NAV-TEST-010/);
    assert.match(result.errors.join("\n"), /empty description: NAV-TEST-010/);
    assert.match(result.errors.join("\n"), /unsupported tier not-a-tier/);
  });

  it("rejects unknown IDs found in executable test titles", () => {
    const root = fixtureRoot();
    writeFixture(root, "unit.test.mjs", 'it("NAV-UNKNOWN-001 should fail", () => {});');
    const result = validateNavigationRequirements({
      root,
      requirements: requirement("NAV-TEST-011"),
      evidence: evidence({ unit: ["unit.test.mjs"] }),
    });

    assert.equal(result.ok, false);
    assert.match(result.errors.join("\n"), /unknown navigation ID NAV-UNKNOWN-001/);
  });

  it("requires evidence for every declared tier", () => {
    const result = validateNavigationRequirements({
      root: fixtureRoot(),
      requirements: [
        ...requirement("NAV-TEST-012", ["static"]),
        ...requirement("NAV-TEST-013", ["unit"]),
        ...requirement("NAV-TEST-014", ["e2e"]),
        ...requirement("NAV-TEST-015", ["ci"]),
      ],
      evidence: evidence(),
    });

    assert.equal(result.ok, false);
    for (const tier of ["static", "unit", "e2e", "ci"]) {
      assert.match(result.errors.join("\n"), new RegExp(`missing ${tier} evidence`));
    }
  });

  it("does not count comments or describe titles as executable evidence", () => {
    const root = fixtureRoot();
    const source = `
      // it("NAV-TEST-016 comment", () => {});
      describe("NAV-TEST-016 describe", () => {});
    `;
    const extracted = extractExecutableTestIds(source, "unit.test.ts");
    assert.deepEqual([...extracted.ids], []);

    writeFixture(root, "unit.test.ts", source);
    const result = validateNavigationRequirements({
      root,
      requirements: requirement("NAV-TEST-016"),
      evidence: evidence({ unit: ["unit.test.ts"] }),
    });
    assert.equal(result.ok, false);
    assert.match(result.errors.join("\n"), /missing unit evidence for NAV-TEST-016/);
  });

  it("keeps the requirement matrix output deterministic", () => {
    const root = fixtureRoot();
    writeFixture(root, "z.test.mjs", 'it("NAV-TEST-018", () => {});');
    writeFixture(root, "a.test.mjs", 'it("NAV-TEST-017", () => {});');
    const requirements = [...requirement("NAV-TEST-018"), ...requirement("NAV-TEST-017")];
    const options = {
      root,
      requirements,
      evidence: evidence({ unit: ["z.test.mjs", "a.test.mjs"] }),
    };
    const first = validateNavigationRequirements(options);
    const second = validateNavigationRequirements(options);
    assert.equal(first.ok, true);
    assert.equal(formatRequirementMatrix(first.matrix), formatRequirementMatrix(second.matrix));
    assert.deepEqual(first.matrix[0].files, ["z.test.mjs"]);
  });
});
