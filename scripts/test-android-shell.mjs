// Exercise archive verification without signing, Gradle or a device.
// This is a ZIP fixture derived from cap sync output, never an installable APK.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { verifyAndroidShell } from "./verify-android-shell.mjs";

test("Android assets match the shell and require local startup", async (t) => {
  const dir = await mkdtemp("build/test-assets-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "assets.zip");
  const zip = new JSZip();
  const root = "android/app/src/main/assets";
  for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const src = join(file.parentPath, file.name);
    zip.file("assets/" + relative(root, src).split(sep).join("/"), await readFile(src));
  }

  const configPath = "assets/capacitor.config.json";
  const config = JSON.parse(await zip.file(configPath).async("string"));
  const origin = new URL(process.env.CAPACITOR_SERVER_URL).origin;
  const count = await verifyAndroidShell(origin);
  async function checkArchive() {
    await writeFile(path, await zip.generateAsync({ type: "nodebuffer" }));
    return verifyAndroidShell(origin, path);
  }
  assert.equal(await checkArchive(), count);
  config.server.url = origin;
  zip.file(configPath, JSON.stringify(config));
  await assert.rejects(checkArchive(), /local Capacitor startup/);
  delete config.server.url;
  config.server.html5mode = true;
  zip.file(configPath, JSON.stringify(config));
  await assert.rejects(checkArchive(), /local Capacitor startup/);
  config.server.html5mode = false;
  zip.file(configPath, JSON.stringify(config));
  zip.remove("assets/public/_next/static/chunks");
  await assert.rejects(checkArchive(), /Missing APK asset/);
});
