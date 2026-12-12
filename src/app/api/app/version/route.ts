import { NextResponse } from "next/server";
import { resolveEffectiveAppVersionConfig } from "@/lib/app-update-db";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * GET /api/app/version
 * Public HTTPS read-only endpoint consumed by the installed Capacitor 7 Android app
 * on launch and foreground resume to check for signed release APK updates.
 *
 * Never exposes secrets, never returns placeholder URLs, and degrades safely to
 * `updateAvailable: false` if no release has been published yet.
 */
export async function GET() {
  try {
    const { effectiveConfig } = await resolveEffectiveAppVersionConfig();
    return NextResponse.json(effectiveConfig, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err) {
    console.error("[App Version GET] Error:", err);
    return NextResponse.json(
      {
        updateAvailable: false,
        error: "Version check temporarily unavailable.",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  }
}
