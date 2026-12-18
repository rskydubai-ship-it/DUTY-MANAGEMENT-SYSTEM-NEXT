// Package the prerendered public landing screen only. Never copy server code,
// authenticated HTML, API responses, or the entire .next directory.
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { execFileSync } from "node:child_process";
import { androidTarget } from "./android-target.mjs";
import { offlinePolicy, readRuntime } from "./android-assets.mjs";

const { mode, origin } = androidTarget();
if (mode !== "release" && (await readdir(".")).some(name =>
  [".env", ".env.local", ".env.production", ".env.production.local"].includes(name)
)) {
  throw new Error("Use a clean test checkout without Next.js environment files.");
}
const runtime = await readRuntime();
execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], {
  stdio: "inherit",
  env: { ...process.env, NEXT_PUBLIC_DMS_TEST_ORIGIN: mode === "release" ? "" : origin },
});

let html = await readFile(".next/server/app/index.html", "utf8");
if (!html.includes("DUTY PUNCH") || !html.includes("/_next/static/")) {
  throw new Error("Expected a prerendered Duty Management System home page");
}

await mkdir("build", { recursive: true });
const output = await mkdtemp("build/offline-shell-");
for (const [source, dest] of [
  ["node_modules/@mediapipe/tasks-vision/LICENSE", "models/mediapipe/wasm/LICENSE"],
  ["node_modules/@mediapipe/tasks-vision/NOTICE", "models/mediapipe/wasm/NOTICE"],
  [".next/static", "_next/static"],
  ["public/app-logo.png", "app-logo.png"],
  ["src/app/icon.png", "icon.png"],
  ["src/app/apple-icon.png", "apple-icon.png"],
  ["public/models", "models"],
  ["public/offline.html", "offline.html"],
]) {
  await cp(source, join(output, dest), { recursive: true });
}

if (mode === "offline") {
  if (!html.includes("<head>")) throw new Error("Missing application head");
  html = html.replace("<head>", "<head>" + offlinePolicy);
}
await writeFile(join(output, "index.html"), html);
await writeFile(join(output, "android-target.json"), JSON.stringify({ mode, origin }));
for (const [name, bytes] of Object.entries(runtime)) {
  await writeFile(join(output, "models/mediapipe/wasm", name), bytes);
}

for (const [, asset] of html.matchAll(/(?:href|src)="(\/[^"?]+)(?:\?[^"]*)?"/g)) {
  if (!(await stat(join(output, asset))).isFile()) {
    throw new Error("Missing offline asset: " + asset);
  }
}
// Only replace our own generated directory, after validating the new shell.
const webDir = "build/offline-shell";
await rm(webDir, { recursive: true, force: true });
await rename(output, webDir);
console.log(webDir);
