import { readFile, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { androidTarget } from "./android-target.mjs";
import { offlinePolicy, verifyWasm, wasmHashes } from "./android-assets.mjs";
import JSZip from "jszip";

// Run against both cap sync output and the final archive. AAPT filtering out
// _next or a lazy chunk must fail verification even if index.html survived.
export async function verifyAndroidShell(expectedOrigin, apk) {
  const { mode, origin } = androidTarget();
  if (origin !== expectedOrigin) throw new Error("Unexpected Android target");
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

  const target = JSON.parse(await asset("public/android-target.json"));
  if (target.mode !== mode || target.origin !== origin) {
    throw new Error("Stale Android shell. Rebuild for this target.");
  }
  for (const name of Object.keys(wasmHashes)) {
    verifyWasm(name, await asset("public/models/mediapipe/wasm/" + name));
  }
  const root = join("build", "offline-shell");
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile());
  const html = (await asset("public/index.html")).toString();
  if ((mode === "offline") !== html.includes(offlinePolicy)) {
    throw new Error("Incorrect offline policy");
  }
  if (!html.includes("DUTY PUNCH") || !html.includes("/_next/static/")) {
    throw new Error("Expected the application, not the placeholder");
  }
  for (const [, url] of html.matchAll(/(?:href|src)="(\/[^"?]+)(?:\?[^"]*)?"/g)) {
    await asset("public" + url);
  }
  const required = [
    /^_next\/static\/chunks\/.+\.js$/, /^_next\/static\/css\/.+\.css$/,
    /^_next\/static\/media\/.+\.woff2$/, /^models\/mediapipe\/face_landmarker\.task$/,
    /^models\/face-api\/face_recognition_model-weights_manifest\.json$/,
    /^models\/face-api\/face_landmark_68_model-weights_manifest\.json$/,
    /^models\/face-api\/tiny_face_detector_model-weights_manifest\.json$/,
    /^models\/face-api\/face_recognition_model\.bin$/,
    /^models\/face-api\/face_landmark_68_model\.bin$/,
    /^models\/face-api\/tiny_face_detector_model\.bin$/,
  ];
  const present = [];
  for (const entry of files) {
    const path = join(entry.parentPath, entry.name);
    const relative = path.slice(root.length + 1).split(sep).join("/");
    const copied = await asset("public/" + relative);
    if (copied.length) present.push(relative);
    if (mode !== "release" && /\.(?:js|html)$/.test(relative) &&
        (copied.includes("duty-management-system-next.vercel.app") ||
          /https?:\/\/[a-z0-9-]+\.supabase\.co\b/i.test(copied.toString()))) {
      throw new Error("Production host in test shell");
    }
    if (!copied.equals(await readFile(path))) {
      throw new Error("Stale or damaged Android asset: " + relative);
    }
  }
  if (required.some(pattern => !present.some(path => pattern.test(path)))) {
    throw new Error("Incomplete Android shell or missing face models");
  }
  return files.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { origin } = androidTarget();
  console.log("Verified Android shell files:", await verifyAndroidShell(origin, process.argv[2]));
}
