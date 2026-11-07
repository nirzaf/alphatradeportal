import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const fixtures = mkdtempSync(join(tmpdir(), "alphatrade-pwa-"));
const ports = [];
const reservations = [];
for (let i = 0; i < 3; i++) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  ports.push(server.address().port);
  reservations.push(server);
}
await Promise.all(reservations.map((server) => new Promise((resolve) => server.close(resolve))));
const portals = ["buyers-frontend", "admin-frontend", "super-admin-frontend"];
function run(args, env = {}) {
  const result = spawnSync("pnpm", args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) throw new Error(`PWA command failed: ${args.join(" ")}`);
}
try {
  for (const portal of portals) {
    for (const version of ["a", "b", "rollback", "remove"]) {
      run(
        [
          "--dir",
          portal,
          "exec",
          "vite",
          "build",
          "--outDir",
          join(fixtures, portal, version),
          "--emptyOutDir",
        ],
        {
          VITE_RELEASE_SHA: version === "rollback" ? "pwa-test-a" : `pwa-test-${version}`,
          VITE_DEPLOYMENT_GENERATION: `pwa-test-${version}`,
          VITE_API_URL: "/api",
          PWA_SELF_DESTROY: String(version === "remove"),
        },
      );
    }
  }
  const playwrightArgs = ["exec", "playwright", "test", "--config", "pwa.playwright.config.ts"];
  if (process.env.PWA_TEST_GREP) playwrightArgs.push("--grep", process.env.PWA_TEST_GREP);
  run(playwrightArgs, {
    PWA_FIXTURES_DIR: fixtures,
    PWA_TEST_PORTS: JSON.stringify(ports),
  });
} finally {
  rmSync(fixtures, { recursive: true, force: true });
}
