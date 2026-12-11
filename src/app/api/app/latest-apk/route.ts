import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const GITHUB_OWNER = "rskydubai-ship-it";
const GITHUB_REPO = "DUTY-MANAGEMENT-SYSTEM-NEXT";
const RELEASE_TAG = "latest-apk";
const PREFERRED_ASSET_NAME = "DutyManagementSystem-latest.apk";
const PRODUCTION_WEB_URL = "https://duty-management-system-next.vercel.app";

const DIRECT_RELEASE_APK_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${RELEASE_TAG}/${PREFERRED_ASSET_NAME}`;

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  updated_at?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

async function probeDirectReleaseAsset(): Promise<{
  available: boolean;
  version: string | null;
  fileName: string | null;
  downloadUrl: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}> {
  try {
    // Direct GitHub Release asset URLs do not consume the 60 req/hr unauthenticated
    // api.github.com IP quota on shared Vercel egress IPs.
    const headRes = await fetch(DIRECT_RELEASE_APK_URL, {
      method: "HEAD",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "DutyManagementSystem-App" },
    });
    if (headRes.ok) {
      const contentLen = Number(headRes.headers.get("content-length") || "0");
      return {
        available: true,
        version: "latest",
        fileName: PREFERRED_ASSET_NAME,
        downloadUrl: DIRECT_RELEASE_APK_URL,
        sizeBytes: Number.isFinite(contentLen) && contentLen > 0 ? contentLen : null,
        updatedAt: headRes.headers.get("last-modified") || null,
      };
    }
  } catch {
    // Fall through cleanly
  }

  return {
    available: false,
    version: null,
    fileName: null,
    downloadUrl: null,
    sizeBytes: null,
    updatedAt: null,
  };
}

async function fetchLatestApkAsset(): Promise<{
  available: boolean;
  version: string | null;
  fileName: string | null;
  downloadUrl: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}> {
  const headers: HeadersInit = {
    Accept: "application/vnd.github+json",
    "User-Agent": "DutyManagementSystem-App",
  };

  const endpoints = [
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${RELEASE_TAG}`,
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const release = (await res.json()) as GitHubReleaseResponse;
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const apkAsset =
        assets.find((a) => a.name === PREFERRED_ASSET_NAME) ||
        assets.find((a) => String(a.name || "").toLowerCase().endsWith(".apk"));

      if (apkAsset?.browser_download_url) {
        return {
          available: true,
          version: release.name || release.tag_name || "latest",
          fileName: apkAsset.name || PREFERRED_ASSET_NAME,
          downloadUrl: apkAsset.browser_download_url,
          sizeBytes: typeof apkAsset.size === "number" ? apkAsset.size : null,
          updatedAt: apkAsset.updated_at || release.published_at || null,
        };
      }
    } catch {
      // Try next endpoint
    }
  }

  // Fallback when api.github.com hits unauthenticated 60 req/hr IP rate limits
  return probeDirectReleaseAsset();
}

/**
 * Permanent public download link for the latest Account 1 Android APK.
 * Automatically resolves and redirects to the latest verified APK published
 * to GitHub Releases (`latest-apk`) by the Android APK workflow.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const metaOnly = searchParams.get("meta") === "1";

  const latest = await fetchLatestApkAsset();

  if (metaOnly) {
    return NextResponse.json(latest, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (latest.available && latest.downloadUrl) {
    return NextResponse.redirect(latest.downloadUrl, {
      status: 302,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  }

  const fallbackHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Duty Management System — Android APK</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1630; color: #f8fafc; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); border-radius: 24px; padding: 28px; text-align: center; }
    h1 { font-size: 18px; margin: 0 0 10px; }
    p { font-size: 13px; color: #cbd5e1; line-height: 1.5; margin: 0 0 20px; }
    a { display: inline-block; padding: 12px 22px; border-radius: 14px; background: linear-gradient(135deg, #2563eb, #06b6d4); color: #fff; font-weight: 700; text-decoration: none; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Duty Management System APK</h1>
    <p>The latest Android APK build is being prepared. You can open the live web portal right now in your browser.</p>
    <a href="${PRODUCTION_WEB_URL}">Open Duty Management System</a>
  </div>
</body>
</html>`;

  return new NextResponse(fallbackHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
