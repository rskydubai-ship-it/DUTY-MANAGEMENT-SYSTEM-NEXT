import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

// Reviewed @mediapipe/tasks-vision 1.3.0 default FilesetResolver pair.
// Re-review on upgrades, including the loader's choice of module variant.
export const wasmHashes = {
  "vision_wasm_internal.js": "63ccda62678e13d5070d638e067406717c299a6e72936979d7c6efc4ae9c272d",
  "vision_wasm_internal.wasm": "c17c385bfc0000852dacf350f92c19a0e4bc353c2e17d96a866259bc9f68fe8e",
};

export function verifyWasm(name, bytes) {
  if (createHash("sha256").update(bytes).digest("hex") !== wasmHashes[name]) {
    throw new Error("MediaPipe runtime integrity mismatch: " + name);
  }
}

export async function readRuntime() {
  const pkg = "node_modules/@mediapipe/tasks-vision";
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
  const installed = JSON.parse(await readFile(pkg + "/package.json", "utf8"));
  if (installed.version !== "1.3.0" || installed.version !== lock.packages[pkg]?.version) {
    throw new Error("Unexpected MediaPipe version. Review local runtime pins.");
  }
  const files = {};
  for (const name of Object.keys(wasmHashes)) {
    const bytes = await readFile(pkg + "/wasm/" + name);
    verifyWasm(name, bytes);
    files[name] = bytes;
  }
  return files;
}

export const offlinePolicy = `<meta http-equiv="Content-Security-Policy" content="connect-src 'self' blob: data:; img-src 'self' data: blob:; media-src 'self' blob: data:; form-action 'self'; object-src 'none'; base-uri 'self'">`;
