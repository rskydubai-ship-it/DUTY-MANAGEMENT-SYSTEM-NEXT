import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();

// Use the API's HTTPS origin so existing relative fetches and HttpOnly
// cookies keep working. Setting server.url would fetch the initial document.
if (!serverUrl) {
  throw new Error("CAPACITOR_SERVER_URL must specify the HTTPS API origin.");
}
const backend = new URL(serverUrl);
if (
  backend.protocol !== "https:" ||
  backend.port || backend.username || backend.password ||
  backend.pathname !== "/" || backend.search || backend.hash
) {
  throw new Error("Use a bare HTTPS API origin without credentials, path, query or custom port.");
}

// Capacitor Android 7 reads server.html5mode at runtime. Disable the SPA
// fallback so extensionless /api/* requests reach the network instead of
// receiving index.html. The root still loads assets/public/index.html.
const server = {
  hostname: backend.hostname,
  androidScheme: "https",
  cleartext: false,
  html5mode: false,
  errorPath: "offline.html",
};

const config: CapacitorConfig = {
  appId: "com.dutymanagement.system",
  appName: "Duty Management System",
  webDir: "build/offline-shell",
  server,
  android: {
    allowMixedContent: false,
  },
  plugins: {
    PushNotifications: {
      // Foreground Android notifications are displayed once via LocalNotifications
      // in AdminPushManager to guarantee zero duplicate notifications.
      presentationOptions: [],
    },
    LocalNotifications: {
      smallIcon: "ic_launcher",
      iconColor: "#1D2D44",
    },
  },
};

export default config;
