// Local debug builds only. Never call a workflow, signing script or upload task.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { androidTarget } from "./android-target.mjs";
import { verifyAndroidShell } from "./verify-android-shell.mjs";
import { prepareDebugProject } from "./android-debug-native.mjs";
import { verifyDebugApk } from "./verify-debug-apk.mjs";

const { mode, origin } = androidTarget();
const action = process.argv[2];
if (mode === "release" || !["--add", "--sync-only", "--assemble"].includes(action)) {
  throw new Error("Specify a local debug action and test target.");
}
const marker = JSON.parse(readFileSync("build/offline-shell/android-target.json", "utf8"));
if (marker.mode !== mode || marker.origin !== origin) {
  throw new Error("Rebuild the shell before changing targets.");
}

const capacitor = "node_modules/@capacitor/cli/bin/capacitor";
if (action === "--add") {
  if (existsSync("android")) throw new Error("Refusing to replace an existing project.");
  execFileSync(process.execPath, [capacitor, "add", "android"], { stdio: "inherit" });
}
const project = "android/app";
if (!existsSync(join(project, "build.gradle"))) {
  throw new Error("Generate a clean project with npm run android:add first.");
}
const gradle = readFileSync(join(project, "build.gradle"), "utf8");
if (/release-signing|signingConfig/.test(gradle) ||
    readdirSync("android", { recursive: true }).some(path =>
      /google-services\.json$|\.(jks|keystore|p12|pfx)$/i.test(path))) {
  throw new Error("Use a clean generated Android project without signing or Firebase files.");
}
prepareDebugProject(project, mode);
execFileSync(process.execPath, [capacitor, "sync", "android"], { stdio: "inherit" });
console.log("Verified debug shell files:", await verifyAndroidShell(origin));
if (action !== "--assemble") process.exit(0);

const windows = process.platform === "win32";
const sdk = process.env.ANDROID_HOME;
const jdk = process.env.JAVA_HOME;
const tools = join(sdk || "", "build-tools/35.0.0");
const executable = name => windows ? name + ".exe" : name;
const java = join(jdk || "", "bin", executable("java"));
const javac = join(jdk || "", "bin", executable("javac"));
const keytool = join(jdk || "", "bin", executable("keytool"));
const signer = join(tools, "lib/apksigner.jar");
const aapt = join(tools, executable("aapt2"));
const missing = [
  ["JDK 21 java", jdk && java],
  ["JDK 21 javac", jdk && javac],
  ["JDK 21 keytool", jdk && keytool],
  ["Android SDK Platform 35", sdk && join(sdk, "platforms/android-35/android.jar")],
  ["Build Tools 35.0.0 aapt2", sdk && aapt],
  ["Build Tools 35.0.0 apksigner.jar", sdk && signer],
  ["Platform Tools adb", sdk && join(sdk, "platform-tools", executable("adb"))],
].filter(([, path]) => !path || !existsSync(path)).map(([name]) => name);
if (missing.length) throw new Error("Check JAVA_HOME and ANDROID_HOME. Missing: " + missing.join(", "));

// Keep the build, debug keystore and caches separate from the operator's home.
// Pass only the variables needed by the JDK and build tools.
const home = mkdtempSync(resolve("build/android-debug-home-"));
const env = {
  PATH: [join(jdk, "bin"), process.env.PATH].join(delimiter),
  JAVA_HOME: jdk, ANDROID_HOME: sdk, HOME: home,
  GRADLE_USER_HOME: resolve("build/android-debug-gradle"),
  ANDROID_USER_HOME: join(home, ".android"),
};
if (windows) {
  env.USERPROFILE = home;
  for (const key of ["SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "windir"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
}
if (!/^javac 21(?:\.|\s)/.test(execFileSync(javac, ["-version"], { env, encoding: "utf8" }))) {
  throw new Error("JAVA_HOME must point to JDK 21.");
}
mkdirSync(env.ANDROID_USER_HOME);
const wrapper = resolve("android/gradle/wrapper/gradle-wrapper.jar");
// Same entry point as gradlew.bat, with argument boundaries preserved even
// for Windows paths with spaces. Never dispatch a shell or a release task.
execFileSync(java, [
  "-Duser.home=" + home, "-classpath", wrapper, "org.gradle.wrapper.GradleWrapperMain",
  "--no-daemon", "-Pandroid.builder.sdkDownload=false",
  "--init-script", resolve("scripts/android-debug.gradle"), ":app:assembleDebug",
], { cwd: "android", env, stdio: "inherit" });
const apk = join(project, "build/outputs/apk/debug/app-debug.apk");
await verifyDebugApk({ apk, env, java, keytool, aapt, signer, origin, mode });
console.log("Verified local debug APK:", apk);
