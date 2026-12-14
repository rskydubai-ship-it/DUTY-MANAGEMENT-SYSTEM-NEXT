#!/usr/bin/env node
/**
 * Release Android APK Verification Gate — Duty Management System (Account 1)
 *
 * Strictly enforces ALL permanent signing and packaging invariants before any
 * release APK may be published:
 *   1. APK exists, is a valid ZIP archive, and meets minimum size threshold.
 *   2. Package ID === `com.dutymanagement.system`.
 *   3. Version code strictly greater than previous published versionCode.
 *   4. Release build is NON-debuggable (`application-debuggable` forbidden).
 *   5. `apksigner verify --verbose --print-certs` succeeds with 1 signer.
 *   6. Signing certificate SHA-256 EXACTLY matches the permanent pinned key:
 *      C5:76:1E:94:83:2B:42:F4:63:D8:A2:FA:72:95:75:62:F6:23:C4:9E:CE:74:E7:39:E3:8A:F8:D6:8E:21:62:C2
 *   7. Packaged `capacitor.config.json` points to HTTPS Production with ZERO
 *      staging URLs or credentials, and required Capacitor plugins exist.
 *
 * Exits with code 1 on ANY failure, blocking publication completely.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EXPECTED_PACKAGE_ID = "com.dutymanagement.system";
const PINNED_CERT_SHA256_HEX =
  "c5761e94832b42f463d8a2fa72957562f623c49ece74e739e38af8d68e2162c2";
const FORBIDDEN_STAGING_DB_PATTERNS = [
  /mzsbdrcutishfoftljsd/i,
  /dms-account1-staging/i,
];
const FORBIDDEN_PREVIEW_HOST_PATTERN = /rskydubai-8194\.vercel\.app/i;

function normalizeHex(str) {
  return String(str || "")
    .replace(/[^a-fA-F0-9]/g, "")
    .toLowerCase();
}

function parseArgs(argv) {
  const opts = {
    apk: "",
    expectedVersionCode: 0,
    previousVersionCode: 0,
    expectedVersionName: "",
    expectedServerUrl: "",
    allowStagingPreview: false,
    expectedCertSha256:
      process.env.ANDROID_SIGNING_CERT_SHA256 || PINNED_CERT_SHA256_HEX,
    apksigner: process.env.APKSIGNER_BIN || "apksigner",
    aapt2: process.env.AAPT2_BIN || "aapt2",
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--apk" && v) {
      opts.apk = v;
      i++;
    } else if (a === "--expected-version-code" && v) {
      opts.expectedVersionCode = Number(v);
      i++;
    } else if (a === "--previous-version-code" && v) {
      opts.previousVersionCode = Number(v);
      i++;
    } else if (a === "--expected-version-name" && v) {
      opts.expectedVersionName = v;
      i++;
    } else if (a === "--expected-server-url" && v) {
      opts.expectedServerUrl = v.replace(/\/+$/, "");
      i++;
    } else if (a === "--allow-staging-preview") {
      opts.allowStagingPreview = true;
    } else if (a === "--expected-cert-sha256" && v) {
      opts.expectedCertSha256 = v;
      i++;
    } else if (a === "--apksigner" && v) {
      opts.apksigner = v;
      i++;
    } else if (a === "--aapt2" && v) {
      opts.aapt2 = v;
      i++;
    }
  }
  return opts;
}

function runTool(bin, args) {
  const isWinBat = process.platform === "win32" && /\.bat$/i.test(bin);
  if (isWinBat) {
    return execFileSync("cmd.exe", ["/c", bin, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return execFileSync(bin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function fail(reason, details = {}) {
  console.error(
    JSON.stringify({ verified: false, error: reason, ...details }, null, 2)
  );
  process.exit(1);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.apk || !fs.existsSync(opts.apk)) {
    fail("APK file does not exist.", { apk: opts.apk });
  }

  const stat = fs.statSync(opts.apk);
  if (stat.size < 1_000_000) {
    fail("APK file is unexpectedly small (< 1 MB).", { sizeBytes: stat.size });
  }

  // Ensure caller-configured cert fingerprint itself matches the hard-pinned permanent key
  const envCertHex = normalizeHex(opts.expectedCertSha256);
  if (envCertHex !== PINNED_CERT_SHA256_HEX) {
    fail(
      "Configured ANDROID_SIGNING_CERT_SHA256 does not match the hard-pinned permanent Duty Management System release certificate.",
      {
        configured: envCertHex,
        pinned: PINNED_CERT_SHA256_HEX,
      }
    );
  }

  // 1. Inspect APK manifest via aapt2
  let badging = "";
  try {
    badging = runTool(opts.aapt2, ["dump", "badging", opts.apk]);
  } catch (err) {
    fail("aapt2 dump badging failed.", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const pkgMatch = badging.match(
    /package:\s+name='([^']+)'\s+versionCode='(\d+)'\s+versionName='([^']+)'/
  );
  if (!pkgMatch) {
    fail("Unable to parse package/versionCode/versionName from aapt2 badging.");
  }

  const packageId = pkgMatch[1];
  const versionCode = Number(pkgMatch[2]);
  const versionName = pkgMatch[3];
  const isDebuggable = /^application-debuggable$/m.test(badging);

  if (packageId !== EXPECTED_PACKAGE_ID) {
    fail("Unexpected package ID in APK.", {
      expected: EXPECTED_PACKAGE_ID,
      actual: packageId,
    });
  }

  // 2. Cryptographic signature verification via apksigner (runs before debuggable check so cert mismatch is always reported)
  let sigOut = "";
  try {
    sigOut = runTool(opts.apksigner, [
      "verify",
      "--verbose",
      "--print-certs",
      opts.apk,
    ]);
  } catch (err) {
    fail("apksigner verification failed — APK signature is invalid or corrupted.", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  if (!/Verifies/i.test(sigOut)) {
    fail("apksigner did not confirm Verifies.");
  }
  const signerCountMatch = sigOut.match(/Number of signers:\s*(\d+)/i);
  const signerCount = signerCountMatch ? Number(signerCountMatch[1]) : 0;
  if (signerCount !== 1) {
    fail("APK must have exactly 1 signer.", { signerCount });
  }
  const v1Verified = /Verified using v1 scheme.*?:\s*true/i.test(sigOut);
  const v2Verified = /Verified using v2 scheme.*?:\s*true/i.test(sigOut);
  const v3Verified = /Verified using v3 scheme.*?:\s*true/i.test(sigOut);
  if (!v2Verified) {
    fail("APK must be verified using APK Signature Scheme v2.");
  }

  const signerDnMatch = sigOut.match(/Signer #1 certificate DN:\s*(.+)/i);
  const signerSha1Match = sigOut.match(
    /Signer #1 certificate SHA-1 digest:\s*([a-fA-F0-9:]+)/i
  );
  const certSha256Match = sigOut.match(
    /Signer #1 certificate SHA-256 digest:\s*([a-fA-F0-9:]+)/i
  );
  const actualCertHex = certSha256Match ? normalizeHex(certSha256Match[1]) : "";
  if (!actualCertHex || actualCertHex !== PINNED_CERT_SHA256_HEX) {
    fail(
      "SIGNING CERTIFICATE MISMATCH! APK was NOT signed with the permanent release keystore (duty-management-release.p12). Blocking publication.",
      {
        expectedSha256: PINNED_CERT_SHA256_HEX,
        actualSha256: actualCertHex || "(missing)",
        debuggable: isDebuggable,
      }
    );
  }

  if (isDebuggable) {
    fail(
      "APK has application-debuggable flag set. Release APKs must NOT be debug-signed or debuggable."
    );
  }
  if (!badging.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
    fail("APK is missing required android.permission.REQUEST_INSTALL_PACKAGES permission.");
  }
  if (!badging.includes("android.permission.POST_NOTIFICATIONS")) {
    fail("APK is missing required android.permission.POST_NOTIFICATIONS permission for Android 13+ push notifications.");
  }
  if (opts.expectedVersionCode > 0 && versionCode !== opts.expectedVersionCode) {
    fail("APK versionCode does not match expected versionCode.", {
      expected: opts.expectedVersionCode,
      actual: versionCode,
    });
  }
  if (opts.previousVersionCode > 0 && versionCode <= opts.previousVersionCode) {
    fail("APK versionCode must be strictly greater than previous published versionCode.", {
      previous: opts.previousVersionCode,
      actual: versionCode,
    });
  }
  if (opts.expectedVersionName && versionName !== opts.expectedVersionName) {
    fail("APK versionName does not match expected versionName.", {
      expected: opts.expectedVersionName,
      actual: versionName,
    });
  }

  // 2b. Verify compiled FileProvider xml/file_paths & Firebase Google Services resources
  let filePathsResource = "";
  let firebaseGoogleServicesApplied = false;
  try {
    const resDump = runTool(opts.aapt2, ["dump", "resources", opts.apk]);
    const fpIdx = resDump.indexOf("xml/file_paths");
    if (fpIdx === -1) {
      fail("Compiled APK is missing xml/file_paths FileProvider resource.");
    }
    const fpSlice = resDump.slice(fpIdx, fpIdx + 400);
    const fpPathMatch =
      fpSlice.match(/\(file\)\s+(res\/[^\s]+\.xml)/i) ||
      fpSlice.match(/(res\/[^\s"')]+\.xml)/i);
    if (!fpPathMatch) {
      fail("Unable to resolve compiled xml/file_paths path in APK resources.");
    }
    filePathsResource = fpPathMatch[1];
    const xmlTree = runTool(opts.aapt2, [
      "dump",
      "xmltree",
      opts.apk,
      "--file",
      filePathsResource,
    ]);
    if (!xmlTree.includes("apk-updates/")) {
      fail("Compiled xml/file_paths is missing apk-updates/ FileProvider cache path.", {
        filePathsResource,
      });
    }

    // Confirm com.google.gms.google-services plugin processed google-services.json into APK resources
    const requiredFirebaseRes = [
      "string/google_app_id",
      "string/gcm_defaultSenderId",
      "string/project_id",
    ];
    const missingFirebaseRes = requiredFirebaseRes.filter(
      (resName) => !resDump.includes(resName)
    );
    if (missingFirebaseRes.length > 0) {
      fail(
        "Compiled APK is missing Firebase Google Services resources. Confirm ANDROID_GOOGLE_SERVICES_JSON_BASE64 is valid and com.google.gms.google-services plugin ran during Gradle build.",
        { missingFirebaseRes }
      );
    }
    firebaseGoogleServicesApplied = true;
  } catch (err) {
    fail("Failed to verify compiled APK resources (FileProvider / Firebase Google Services).", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // 3. Extract & verify packaged Capacitor config, plugins, and zero staging references
  const tmpDir = fs.mkdtempSync(path.join(path.dirname(opts.apk), "verify-apk-"));
  try {
    execFileSync(
      process.platform === "win32" ? "tar" : "unzip",
      process.platform === "win32"
        ? [
            "-xf",
            opts.apk,
            "-C",
            tmpDir,
            "assets/capacitor.config.json",
            "assets/capacitor.plugins.json",
            "assets/public/offline.html",
          ]
        : [
            "-o",
            "-q",
            opts.apk,
            "assets/capacitor.config.json",
            "assets/capacitor.plugins.json",
            "assets/public/offline.html",
            "-d",
            tmpDir,
          ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const capCfgRaw = fs.readFileSync(
      path.join(tmpDir, "assets/capacitor.config.json"),
      "utf8"
    );
    const capPluginsRaw = fs.readFileSync(
      path.join(tmpDir, "assets/capacitor.plugins.json"),
      "utf8"
    );

    for (const pat of FORBIDDEN_STAGING_DB_PATTERNS) {
      if (pat.test(capCfgRaw)) {
        fail("Forbidden staging database reference found in packaged capacitor.config.json.");
      }
    }
    if (!opts.allowStagingPreview && FORBIDDEN_PREVIEW_HOST_PATTERN.test(capCfgRaw)) {
      fail("Forbidden staging preview URL found in Production release capacitor.config.json.");
    }

    const capCfg = JSON.parse(capCfgRaw);
    if (capCfg.appId !== EXPECTED_PACKAGE_ID) {
      fail("Packaged capacitor.config.json appId mismatch.", {
        actual: capCfg.appId,
      });
    }
    const serverUrl = String(capCfg.server?.url || "").replace(/\/+$/, "");
    if (!serverUrl.startsWith("https://")) {
      fail("Packaged capacitor.config.json server.url must use https://.", {
        serverUrl,
      });
    }
    if (opts.expectedServerUrl && serverUrl !== opts.expectedServerUrl) {
      fail("Packaged server.url does not match expected backend URL.", {
        expected: opts.expectedServerUrl,
        actual: serverUrl,
      });
    }

    const plugins = JSON.parse(capPluginsRaw);
    const pkgs = plugins.map((p) => p.pkg);
    for (const reqPkg of [
      "@capacitor/app",
      "@capacitor/filesystem",
      "@capacitor/local-notifications",
      "@capacitor/push-notifications",
      "@capacitor/share",
    ]) {
      if (!pkgs.includes(reqPkg)) {
        fail("Missing required Capacitor plugin in packaged APK.", {
          missing: reqPkg,
          found: pkgs,
        });
      }
    }

    // 4. Compute APK file SHA-256
    const sha256 = crypto
      .createHash("sha256")
      .update(fs.readFileSync(opts.apk))
      .digest("hex");

    const summary = {
      verified: true,
      packageId,
      versionName,
      versionCode,
      debuggable: false,
      sizeBytes: stat.size,
      apkSha256: sha256,
      signerDn: signerDnMatch ? signerDnMatch[1].trim() : "",
      signingSchemes: { v1: v1Verified, v2: v2Verified, v3: v3Verified },
      signingCertSha1: signerSha1Match
        ? normalizeHex(signerSha1Match[1]).toUpperCase().match(/.{2}/g).join(":")
        : "",
      signingCertSha256: actualCertHex
        .toUpperCase()
        .match(/.{2}/g)
        .join(":"),
      filePathsResource,
      firebaseGoogleServicesApplied,
      buildTarget: opts.allowStagingPreview ? "staging-preview" : "production",
      serverUrl,
      plugins: pkgs,
    };

    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(
        process.env.GITHUB_OUTPUT,
        `apk_sha256=${sha256}\napk_size_bytes=${stat.size}\n`,
        "utf8"
      );
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
