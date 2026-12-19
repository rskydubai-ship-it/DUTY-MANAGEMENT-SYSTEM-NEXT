import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { verifyAndroidShell } from "./verify-android-shell.mjs";

const productionPin = "c5761e94832b42f463d8a2fa72957562f623c49ece74e739e38af8d68e2162c2";

export function verifyDebugMetadata({ badging, permissions, manifest, signature, debugDigest, mode }) {
  const digest = signature.match(/Signer #1 certificate SHA-256 digest:\s*([a-fA-F0-9:]+)/)?.[1]
    .replaceAll(":", "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(debugDigest) || digest !== debugDigest || digest === productionPin ||
      !/^Verifies$/m.test(signature) || !/^Number of signers: 1$/m.test(signature) ||
      !/^Signer #1 certificate DN: .*CN=Android Debug(?:,|$)/m.test(signature)) {
    throw new Error("Invalid or unexpected debug signer. Do not install.");
  }
  if (!/^package: name='com\.dutymanagement\.system' versionCode='1' versionName='1\.0'/m.test(badging) ||
      !/^application-debuggable$/m.test(badging) ||
      !/^launchable-activity: name='com\.dutymanagement\.system\.MainActivity'/m.test(badging)) {
    throw new Error("Unexpected debug package, version, launch activity or debuggable flag.");
  }
  if (!["offline", "integration"].includes(mode)) throw new Error("Invalid debug target");
  for (const dump of [permissions, manifest]) {
    if (!dump.includes("android.permission.CAMERA") ||
        dump.includes("android.permission.INTERNET") !== (mode === "integration")) {
      throw new Error("Unexpected compiled manifest permissions. Do not install.");
    }
  }
}

export async function verifyDebugApk({ apk, env, java, keytool, aapt, signer, origin, mode }) {
  function inspect(tool, ...args) {
    return execFileSync(tool, [...args, apk], { env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  }
  // Use the SDK's JAR directly, avoiding .bat quoting and shell expansion.
  const signature = inspect(java, "-jar", signer, "verify", "--verbose", "--print-certs");
  const certificate = execFileSync(keytool, [
    "-exportcert", "-alias", "AndroidDebugKey", "-keystore",
    join(env.ANDROID_USER_HOME, "debug.keystore"), "-storepass", "android",
  ], { env });
  verifyDebugMetadata({
    mode, signature, debugDigest: createHash("sha256").update(certificate).digest("hex"),
    badging: inspect(aapt, "dump", "badging"),
    permissions: inspect(aapt, "dump", "permissions"),
    manifest: inspect(aapt, "dump", "xmltree", "--file", "AndroidManifest.xml"),
  });

  // The messaging library itself contains the resource *name* in DEX.
  // Reject actual generated Google Services resources, not library code.
  if (/string\/(google_app_id|gcm_defaultSenderId|google_api_key)\b/.test(inspect(aapt, "dump", "resources"))) {
    throw new Error("Unexpected Firebase configuration in debug APK. Do not install.");
  }
  await verifyAndroidShell(origin, apk);
  const bytes = readFileSync(apk);
  const zip = await JSZip.loadAsync(bytes);
  // Also cover native resources, extra assets and DEX strings outside the shell.
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const data = await entry.async("nodebuffer");
    for (const encoding of ["utf8", "utf16le"]) {
      if (data.includes(Buffer.from("duty-management-system-next.vercel.app", encoding)) ||
          data.includes(Buffer.from(".supabase.co", encoding))) {
        throw new Error("Unexpected backend or Firebase reference in debug APK. Do not install.");
      }
    }
  }
  console.log("Verified debug APK, com.dutymanagement.system 1.0 (1), target", mode);
  console.log("APK SHA-256", createHash("sha256").update(bytes).digest("hex"));
}
