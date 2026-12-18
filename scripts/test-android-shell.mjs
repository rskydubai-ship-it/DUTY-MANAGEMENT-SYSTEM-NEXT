// Exercise archive verification without signing, Gradle or a device.
// This is a ZIP fixture derived from cap sync output, never an installable APK.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { androidTarget } from "./android-target.mjs";
import { verifyAndroidShell } from "./verify-android-shell.mjs";

test("Android test targets fail closed without an exact local test pair", () => {
  const offline = { DMS_ANDROID_TARGET: "offline", CAPACITOR_SERVER_URL: "https://offline.invalid" };
  const integration = { DMS_ANDROID_TARGET: "integration", CAPACITOR_SERVER_URL: "https://dms-integration.test" };
  const production = "https://duty-management-system-next.vercel.app";
  assert.equal(androidTarget(offline).mode, "offline");
  assert.equal(androidTarget(integration).mode, "integration");
  for (const env of [
    {}, { DMS_ANDROID_TARGET: "offline" }, { CAPACITOR_SERVER_URL: production },
    { ...offline, CAPACITOR_SERVER_URL: production },
    { ...integration, CAPACITOR_SERVER_URL: production },
    { ...offline, CAPACITOR_SERVER_URL: integration.CAPACITOR_SERVER_URL },
    { ...integration, CAPACITOR_SERVER_URL: offline.CAPACITOR_SERVER_URL },
    { ...offline, CAPACITOR_SERVER_URL: "https://offline.invalid/path" },
    { ...offline, CAPACITOR_SERVER_URL: "https://offline.invalid.example.org" },
    { ...offline, ANDROID_KEYSTORE_BASE64: "fixture" },
    { ...offline, ANDROID_GOOGLE_SERVICES_JSON_BASE64: "fixture" },
    { ...offline, NEXT_PUBLIC_SUPABASE_URL: "fixture" },
    { ...offline, GITHUB_ACTIONS: "true" },
    { GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/feat/offline-first-egress-optimization",
      GITHUB_EVENT_NAME: "workflow_dispatch", CAPACITOR_SERVER_URL: production,
      GITHUB_REPOSITORY: "rskydubai-ship-it/DUTY-MANAGEMENT-SYSTEM-NEXT" },
  ]) assert.throws(() => androidTarget(env));
});

test("Offline debug overlay removes inherited network permission", async () => {
  assert.equal(androidTarget().mode, "offline");
  const manifest = await readFile("android/app/src/debug/AndroidManifest.xml", "utf8");
  assert.match(manifest, /<uses-permission android:name="android\.permission\.INTERNET" tools:node="remove"/);
});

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
  const wasm = "assets/public/models/mediapipe/wasm/vision_wasm_internal.wasm";
  const binary = await zip.file(wasm).async("nodebuffer");
  zip.remove(wasm);
  await assert.rejects(checkArchive(), /Missing APK asset/);
  zip.file(wasm, "damaged");
  await assert.rejects(checkArchive(), /integrity mismatch/);
  zip.file(wasm, binary);
  const marker = "assets/public/android-target.json";
  const original = await zip.file(marker).async("string");
  zip.file(marker, JSON.stringify({ mode: "integration", origin }));
  await assert.rejects(checkArchive(), /Stale Android shell/);
  zip.file(marker, original);
  zip.remove("assets/public/_next/static/chunks");
  await assert.rejects(checkArchive(), /Missing APK asset/);
});
