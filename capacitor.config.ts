import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();
const appVersion = process.env.APP_VERSION ?? "1.0.0";

const entryScript =
  typeof process !== "undefined" ? String(process.argv[1] ?? "") : "";
const invokedByCapacitorCli =
  /[/\\]cap(\.cmd|\.ps1)?$/i.test(entryScript) ||
  /capacitor([/\\]|$)|\.bin[/\\](cap|capacitor)/i.test(entryScript);

const isBuildContext = invokedByCapacitorCli || Boolean(process.env.CI);

if (isBuildContext && !serverUrl) {
  throw new Error(
    "CAPACITOR_SERVER_URL is not set. Refusing to build an Android APK without a live HTTPS production URL."
  );
}

if (serverUrl && !/^https:\/\//i.test(serverUrl)) {
  throw new Error(
    `CAPACITOR_SERVER_URL must use https://, received: ${serverUrl}`
  );
}

const normalizedServerUrl = serverUrl
  ? serverUrl.replace(/\/+$/, "")
  : undefined;

const config: CapacitorConfig = {
  appId: "com.dutymanagement.system",
  appName: "Duty Management System",
  webDir: "public",
  server: normalizedServerUrl
    ? {
        url: normalizedServerUrl,
        cleartext: false,
        androidScheme: "https",
        errorPath: "offline.html",
      }
    : undefined,
  android: {
    allowMixedContent: false,
  },
};

console.log(
  `[capacitor.config] appId=${config.appId} version=${appVersion} server.url=${
    normalizedServerUrl ?? "(unset)"
  }`
);

export default config;
