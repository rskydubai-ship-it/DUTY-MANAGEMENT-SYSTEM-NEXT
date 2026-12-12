#!/usr/bin/env node
/**
 * Smart Android APK Change Detector — Duty Management System (Account 1)
 *
 * Inspects actual Git changes (handling merge commits safely) and decides
 * whether a new Android APK build is genuinely required:
 *   - Web-only changes (Next.js UI, CSS, API routes, salary/attendance/ads/auth,
 *     Supabase SQL migrations) deploy live via Vercel without rebuilding APK.
 *   - Native Android / Capacitor / permission / icon / workflow changes OR
 *     explicit manual override (`REQUIRES_APK_BUILD=true`) trigger an APK build.
 *   - Dependency files (`package.json` / `package-lock.json`) are inspected by
 *     content diff so pure web npm updates do NOT trigger unnecessary APK builds.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";

const DIRECT_NATIVE_PATH_RULES = [
  { pattern: /^android\//i, label: "Native Android project files (android/**)" },
  {
    pattern: /^android-native\//i,
    label: "Native Android plugin / signing / manifest sources (android-native/**)",
  },
  {
    pattern: /^capacitor\.config\.(ts|js|mjs|cjs|json)$/i,
    label: "Capacitor configuration (capacitor.config.*)",
  },
  {
    pattern: /^assets\/android-icons\//i,
    label: "Android app launcher icons / splash assets",
  },
  {
    pattern: /^public\/offline\.html$/i,
    label: "Packaged Android offline fallback page (public/offline.html)",
  },
  {
    pattern: /^\.github\/workflows\/android-apk\.yml$/i,
    label: "Android APK build & signing workflow",
  },
  {
    pattern: /^scripts\/(detect-apk-changes|verify-release-apk)\.mjs$/i,
    label: "Android APK detection / verification script",
  },
];

const NATIVE_PACKAGE_NAME_RE =
  /^(@capacitor\/|capacitor-|cordova-|@capacitor-community\/|@ionic\/|@capgo\/|@capawesome\/)/i;

function runGit(args, allowFailure = false) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (err) {
    if (allowFailure) return null;
    throw err;
  }
}

function parseArgs(argv) {
  const opts = {
    before: "",
    after: "HEAD",
    manualOverride: false,
    commitMessage: "",
    filesOverride: null,
    pkgBeforeJson: null,
    pkgAfterJson: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--before" && next !== undefined) {
      opts.before = next;
      i++;
    } else if (arg === "--after" && next !== undefined) {
      opts.after = next;
      i++;
    } else if (arg === "--manual-override" && next !== undefined) {
      opts.manualOverride = String(next).toLowerCase() === "true";
      i++;
    } else if (arg === "--commit-message" && next !== undefined) {
      opts.commitMessage = next;
      i++;
    } else if (arg === "--files" && next !== undefined) {
      opts.filesOverride = next
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      i++;
    } else if (arg === "--pkg-before" && next !== undefined) {
      opts.pkgBeforeJson = next;
      i++;
    } else if (arg === "--pkg-after" && next !== undefined) {
      opts.pkgAfterJson = next;
      i++;
    }
  }
  return opts;
}

function extractNativeDepsSnapshot(pkgJsonText) {
  if (!pkgJsonText) return null;
  try {
    const parsed = JSON.parse(pkgJsonText);
    const nativeEntries = {};
    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const obj = parsed?.[section];
      if (obj && typeof obj === "object") {
        for (const [name, version] of Object.entries(obj)) {
          if (NATIVE_PACKAGE_NAME_RE.test(name)) {
            nativeEntries[`${section}:${name}`] = String(version);
          }
        }
      }
    }
    const scripts = parsed?.scripts;
    if (scripts && typeof scripts === "object") {
      for (const [k, v] of Object.entries(scripts)) {
        if (/^(android|cap|capacitor)/i.test(k)) {
          nativeEntries[`script:${k}`] = String(v);
        }
      }
    }
    return nativeEntries;
  } catch {
    return null;
  }
}

export function diffNativePackageJson(beforeText, afterText) {
  const beforeSnap = extractNativeDepsSnapshot(beforeText);
  const afterSnap = extractNativeDepsSnapshot(afterText);
  if (!beforeSnap || !afterSnap) {
    return { changed: true, changes: ["Unable to parse package.json safely (conservative rebuild)"] };
  }

  const allKeys = new Set([...Object.keys(beforeSnap), ...Object.keys(afterSnap)]);
  const changes = [];
  for (const key of Array.from(allKeys).sort()) {
    const prev = beforeSnap[key];
    const curr = afterSnap[key];
    if (prev !== curr) {
      changes.push(`${key}: ${prev ?? "(none)"} -> ${curr ?? "(removed)"}`);
    }
  }
  return { changed: changes.length > 0, changes };
}

function diffNativeLockfile(beforeRef, afterRef) {
  if (!beforeRef || /^0+$/.test(beforeRef)) return { changed: false, changes: [] };
  const diffText = runGit(
    ["diff", "-U0", `${beforeRef}..${afterRef}`, "--", "package-lock.json"],
    true
  );
  if (!diffText) return { changed: false, changes: [] };

  const lines = diffText.split(/\r?\n/);
  const nativeLockHits = [];
  for (const line of lines) {
    if (
      /^[+-]/.test(line) &&
      !line.startsWith("+++") &&
      !line.startsWith("---") &&
      /"node_modules\/(@capacitor\/|capacitor-|cordova-|@capacitor-community\/|@ionic\/|@capgo\/|@capawesome\/)/i.test(
        line
      )
    ) {
      nativeLockHits.push(line.trim().slice(0, 120));
    }
  }
  return {
    changed: nativeLockHits.length > 0,
    changes: nativeLockHits.slice(0, 10),
  };
}

function getChangedFiles(beforeRef, afterRef) {
  const isZeroBefore = !beforeRef || /^0+$/.test(beforeRef);
  if (!isZeroBefore) {
    const validBefore = runGit(["cat-file", "-t", beforeRef], true);
    if (validBefore === "commit") {
      // `before..after` compares exact tree states across merge commits cleanly
      const out = runGit(["diff", "--name-only", beforeRef, afterRef], true);
      if (out !== null) {
        return out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
  }

  // Fallback for initial push or shallow clone: inspect first-parent diff of commit
  const out = runGit(
    ["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", afterRef],
    true
  );
  return (out || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function evaluateApkBuildRequirement(opts) {
  const envOverride = String(process.env.REQUIRES_APK_BUILD || "").toLowerCase() === "true";
  const msg =
    opts.commitMessage ||
    runGit(["log", "-1", "--pretty=%B", opts.after || "HEAD"], true) ||
    "";
  const trailerOverride = /REQUIRES_APK_BUILD\s*=\s*true/i.test(msg);

  if (opts.manualOverride || envOverride || trailerOverride) {
    return {
      buildRequired: true,
      triggerCategory: "MANUAL_OVERRIDE",
      reason:
        "Explicit REQUIRES_APK_BUILD=true override enabled; triggering Android APK build.",
      matchedFiles: [],
      ignoredWebFilesCount: 0,
      nativeDepChanges: [],
    };
  }

  const changedFiles =
    Array.isArray(opts.filesOverride) && opts.filesOverride.length > 0
      ? opts.filesOverride
      : getChangedFiles(opts.before, opts.after);

  if (changedFiles.length === 0) {
    return {
      buildRequired: false,
      triggerCategory: "NO_CHANGES",
      reason: "No changed files detected between previous and current commit.",
      matchedFiles: [],
      ignoredWebFilesCount: 0,
      nativeDepChanges: [],
    };
  }

  const matchedFiles = [];
  const reasons = [];
  const nativeDepChanges = [];
  let ignoredWebFilesCount = 0;

  for (const file of changedFiles) {
    const directRule = DIRECT_NATIVE_PATH_RULES.find((r) => r.pattern.test(file));
    if (directRule) {
      matchedFiles.push(file);
      if (!reasons.includes(directRule.label)) {
        reasons.push(directRule.label);
      }
      continue;
    }

    if (file === "package.json") {
      const beforePkg =
        opts.pkgBeforeJson !== null
          ? opts.pkgBeforeJson
          : opts.before && !/^0+$/.test(opts.before)
            ? runGit(["show", `${opts.before}:package.json`], true)
            : null;
      const afterPkg =
        opts.pkgAfterJson !== null
          ? opts.pkgAfterJson
          : runGit(["show", `${opts.after}:package.json`], true);

      const depDiff = diffNativePackageJson(beforePkg, afterPkg);
      if (depDiff.changed) {
        matchedFiles.push(file);
        nativeDepChanges.push(...depDiff.changes);
        reasons.push("Capacitor / native Android dependency change in package.json");
      } else {
        ignoredWebFilesCount++;
      }
      continue;
    }

    if (file === "package-lock.json") {
      const lockDiff = diffNativeLockfile(opts.before, opts.after);
      if (lockDiff.changed) {
        matchedFiles.push(file);
        nativeDepChanges.push(...lockDiff.changes);
        reasons.push("Capacitor / native Android package lockfile change");
      } else {
        ignoredWebFilesCount++;
      }
      continue;
    }

    ignoredWebFilesCount++;
  }

  if (matchedFiles.length > 0) {
    return {
      buildRequired: true,
      triggerCategory:
        nativeDepChanges.length > 0 && reasons.length === 1
          ? "CAPACITOR_DEPENDENCY_CHANGE"
          : "NATIVE_ANDROID_CHANGE",
      reason: `APK rebuild required: ${reasons.join("; ")}.`,
      matchedFiles,
      ignoredWebFilesCount,
      nativeDepChanges,
    };
  }

  return {
    buildRequired: false,
    triggerCategory: "WEB_ONLY_CHANGE",
    reason: `Web-only change (${ignoredWebFilesCount} non-native file${
      ignoredWebFilesCount === 1 ? "" : "s"
    }). Deployed automatically via Vercel; existing Android APK loads live Production HTTPS without rebuild.`,
    matchedFiles: [],
    ignoredWebFilesCount,
    nativeDepChanges: [],
  };
}

function writeGithubOutput(result) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  const lines = [
    `build_required=${result.buildRequired ? "true" : "false"}`,
    `trigger_category=${result.triggerCategory}`,
    `reason=${result.reason.replace(/[\r\n]+/g, " ")}`,
    `matched_files=${result.matchedFiles.join(",")}`,
  ];
  fs.appendFileSync(outFile, `${lines.join("\n")}\n`, "utf8");
}

// Run as CLI when invoked directly
const invokedPath = process.argv[1] || "";
if (invokedPath.endsWith("detect-apk-changes.mjs")) {
  const opts = parseArgs(process.argv.slice(2));
  const result = evaluateApkBuildRequirement(opts);
  writeGithubOutput(result);
  console.log(JSON.stringify(result, null, 2));
}
