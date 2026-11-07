// @vitest-environment node

import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { portalReleaseConfig, portalReleasePlugin } from "../src/pwa/vite-release";

const tempDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("portal release build metadata", () => {
  it("defaults local builds and keeps portal identity in the build ID", () => {
    const oldSha = process.env.VITE_RELEASE_SHA;
    const oldGeneration = process.env.VITE_DEPLOYMENT_GENERATION;
    delete process.env.VITE_RELEASE_SHA;
    delete process.env.VITE_DEPLOYMENT_GENERATION;
    try {
      expect(portalReleaseConfig("buyer")).toMatchObject({
        portal: "buyer",
        releaseSha: "local",
        deploymentGeneration: "local",
        buildId: "buyer:local:local",
        protocolVersion: 1,
      });
    } finally {
      if (oldSha === undefined) delete process.env.VITE_RELEASE_SHA;
      else process.env.VITE_RELEASE_SHA = oldSha;
      if (oldGeneration === undefined) delete process.env.VITE_DEPLOYMENT_GENERATION;
      else process.env.VITE_DEPLOYMENT_GENERATION = oldGeneration;
    }
  });

  it("writes the exact release identity to the resolved build output", async () => {
    const oldSha = process.env.VITE_RELEASE_SHA;
    const oldGeneration = process.env.VITE_DEPLOYMENT_GENERATION;
    process.env.VITE_RELEASE_SHA = "release-sha";
    process.env.VITE_DEPLOYMENT_GENERATION = "deploy-generation";
    try {
      const identity = portalReleaseConfig("admin");
      const root = await mkdtemp(path.join(os.tmpdir(), "alphatrade-release-plugin-"));
      tempDirectories.push(root);
      const plugin = portalReleasePlugin(identity);
      plugin.configResolved?.({ root, build: { outDir: "build-output" } } as never);
      await (plugin.closeBundle as () => Promise<void>)();
      await expect(
        readFile(path.join(root, "build-output", "app-release.json"), "utf8"),
      ).resolves.toBe(JSON.stringify(identity) + "\n");
    } finally {
      if (oldSha === undefined) delete process.env.VITE_RELEASE_SHA;
      else process.env.VITE_RELEASE_SHA = oldSha;
      if (oldGeneration === undefined) delete process.env.VITE_DEPLOYMENT_GENERATION;
      else process.env.VITE_DEPLOYMENT_GENERATION = oldGeneration;
    }
  });
});
