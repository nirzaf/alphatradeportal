import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";
import { createBuildId, PWA_PROTOCOL_VERSION, type PortalName } from "./release-identity.ts";

export function portalReleaseConfig(portal: PortalName) {
  const releaseSha = process.env.VITE_RELEASE_SHA || "local";
  const deploymentGeneration = process.env.VITE_DEPLOYMENT_GENERATION || "local";
  return {
    portal,
    releaseSha,
    deploymentGeneration,
    buildId: createBuildId(portal, releaseSha, deploymentGeneration),
    protocolVersion: PWA_PROTOCOL_VERSION,
  };
}

export function portalReleasePlugin(identity: ReturnType<typeof portalReleaseConfig>): Plugin {
  let outputDirectory = "dist";
  return {
    name: "alphatrade-portal-release-manifest",
    configResolved(config) {
      outputDirectory = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await mkdir(outputDirectory, { recursive: true });
      await writeFile(
        path.join(outputDirectory, "app-release.json"),
        JSON.stringify(identity) + "\n",
        "utf8",
      );
    },
  };
}
