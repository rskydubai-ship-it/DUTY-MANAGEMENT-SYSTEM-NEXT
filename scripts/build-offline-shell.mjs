// Package the prerendered public landing screen only. Never copy server code,
// authenticated HTML, API responses, or the entire .next directory.
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const html = await readFile(".next/server/app/index.html", "utf8");
if (!html.includes("DUTY PUNCH") || !html.includes("/_next/static/")) {
  throw new Error("Expected a prerendered Duty Management System home page");
}

await mkdir("build", { recursive: true });
const output = await mkdtemp("build/offline-shell-");
for (const [source, dest] of [
  [".next/server/app/index.html", "index.html"],
  [".next/static", "_next/static"],
  ["public/app-logo.png", "app-logo.png"],
  ["src/app/icon.png", "icon.png"],
  ["src/app/apple-icon.png", "apple-icon.png"],
  ["public/models", "models"],
  ["public/offline.html", "offline.html"],
]) {
  await cp(source, join(output, dest), { recursive: true });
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
