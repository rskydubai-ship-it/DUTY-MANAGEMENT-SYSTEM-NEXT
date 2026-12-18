import { readFile, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";

// Run against both cap sync output and the final archive. AAPT filtering out
// _next or a lazy chunk must fail verification even if index.html survived.
export async function verifyAndroidShell(expectedOrigin, apk) {
  const archive = apk ? await JSZip.loadAsync(await readFile(apk)) : null;
  async function asset(path) {
    if (!archive) return readFile(join("android/app/src/main/assets", path));
    const file = archive.file("assets/" + path);
    if (!file) throw new Error("Missing APK asset: " + path);
    return file.async("nodebuffer");
  }

  const config = JSON.parse(await asset("capacitor.config.json"));
  const server = config.server;
  if (
    config.appId !== "com.dutymanagement.system" ||
    !server?.hostname || "url" in server || server.appStartPath ||
    server.androidScheme !== "https" ||
    server.cleartext !== false || server.html5mode !== false ||
    server.errorPath !== "offline.html" ||
    "https://" + server.hostname !== expectedOrigin
  ) {
    throw new Error("Expected local Capacitor startup with matching HTTPS API origin");
  }

  const root = join("build", "offline-shell");
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile());
  const html = (await asset("public/index.html")).toString();
  if (!html.includes("DUTY PUNCH") || !html.includes("/_next/static/")) {
    throw new Error("Expected the application, not the placeholder");
  }
  for (const [, url] of html.matchAll(/(?:href|src)="(\/[^"?]+)(?:\?[^"]*)?"/g)) {
    await asset("public" + url);
  }
  for (const entry of files) {
    const path = join(entry.parentPath, entry.name);
    const relative = path.slice(root.length + 1).split(sep).join("/");
    const copied = await asset("public/" + relative);
    if (!copied.equals(await readFile(path))) {
      throw new Error("Stale or damaged Android asset: " + relative);
    }
  }
  return files.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = new URL(process.env.CAPACITOR_SERVER_URL).origin;
  console.log("Verified Android shell files:", await verifyAndroidShell(origin, process.argv[2]));
}
