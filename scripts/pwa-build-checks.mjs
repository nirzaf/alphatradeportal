import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
export function checkPwaBuild(dist, name) {
  const manifest = JSON.parse(readFileSync(join(dist, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, name);
  for (const key of ["id", "scope", "start_url"]) assert.equal(manifest[key], "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.icons.filter((icon) => icon.purpose === "maskable").length, 1);
  for (const [file, size] of [
    ["pwa-192x192.png", 192],
    ["pwa-512x512.png", 512],
    ["pwa-maskable-512x512.png", 512],
    ["apple-touch-icon.png", 180],
  ]) {
    const png = readFileSync(join(dist, file));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  const html = readFileSync(join(dist, "index.html"), "utf8");
  assert.equal((html.match(/rel="manifest"/g) ?? []).length, 1);
  const sw = readFileSync(join(dist, "sw.js"), "utf8");
  assert.ok(Buffer.byteLength(sw) < 64 * 1024, "Worker exceeds 64 KiB");
  const precache = sw.match(/addToCacheList\((\[[\s\S]*?\])\)/);
  assert.ok(precache, "Missing emitted precache manifest");
  const entries = JSON.parse(precache[1]).map((entry) => entry.url);
  assert.ok(
    entries.includes("index.html") && entries.length > 10,
    "Missing emitted precache manifest",
  );
  let bytes = 0;
  for (const file of entries) {
    assert.match(
      file,
      /^(?:assets\/[^/]+\.(?:js|css)|index\.html|manifest\.webmanifest|pwa-[^/]+\.png|apple-touch-icon\.png|atc-logo-transparent\.png)$/,
    );
    bytes += statSync(join(dist, file)).size;
  }
  assert.ok(bytes <= 4 * 1024 * 1024, "Static precache exceeds 4 MiB");
  console.log(
    `${name}: ${entries.length} static precache entries, ${bytes} bytes; worker ${Buffer.byteLength(sw)} bytes`,
  );
}
