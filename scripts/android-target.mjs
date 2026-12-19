// Only these paired values are accepted. Neither target resolves to a public
// production site. The integration host needs private DNS and trusted HTTPS.
const testOrigins = {
  offline: "https://offline.invalid",
  integration: "https://dms-integration.test",
};

export function androidTarget(env = process.env) {
  const mode = env.DMS_ANDROID_TARGET;
  const origin = env.CAPACITOR_SERVER_URL;
  if (mode === "offline" || mode === "integration") {
    if (env.GITHUB_ACTIONS || Object.keys(env).some(key =>
      /^(ANDROID_(KEYSTORE|KEY_|SIGNING|GOOGLE_SERVICES)|FIREBASE_|GOOGLE_APPLICATION_CREDENTIALS|ORG_GRADLE_PROJECT_|DATABASE_URL|SUPABASE_|NEXT_PUBLIC_SUPABASE_|NEXT_PUBLIC_FIREBASE_)/i.test(key)
    )) {
      throw new Error("Use a local environment without signing, Firebase or database bindings.");
    }
    if (origin !== testOrigins[mode]) {
      throw new Error("Android test mode requires its exact reserved HTTPS origin.");
    }
    return { mode, origin };
  }

  // Keep the existing main-only release path. Never inherit the workflow's
  // production URL fallback for a branch test build.
  if (
    mode === undefined &&
    env.GITHUB_ACTIONS === "true" &&
    env.GITHUB_REPOSITORY === "rskydubai-ship-it/DUTY-MANAGEMENT-SYSTEM-NEXT" &&
    env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    origin === "https://duty-management-system-next.vercel.app"
  ) {
    return { mode: "release", origin };
  }
  throw new Error("Missing or unsupported Android build target. Select offline or integration explicitly.");
}
