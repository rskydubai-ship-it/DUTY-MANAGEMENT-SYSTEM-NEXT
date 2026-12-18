import type { CapacitorConfig } from "@capacitor/cli";

import { androidTarget } from "./scripts/android-target.mjs";

// No remote startup URL. Existing cookie and API requests keep the same origin.
const backend = new URL(androidTarget().origin);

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
