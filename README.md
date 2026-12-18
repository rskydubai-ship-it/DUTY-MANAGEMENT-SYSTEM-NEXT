# DUTY MANAGEMENT SYSTEM

A brand-new, independent, production-ready **Duty Management System** built with Next.js (App Router), React, TypeScript, Tailwind CSS (Floating Glass UI), PostgreSQL (Supabase), Drizzle ORM, and Capacitor 7 for Android APK delivery.

## Key Features

- **Floating Glass UI Design**: Translucent frosted cards, ambient mesh backgrounds, light/dark themes, rounded floating bottom navigation on authenticated screens, mobile-first with zero horizontal overflow.
- **Landing Screen**: Four immediate options visible without scrolling on mobile (`DUTY PUNCH`, `EMPLOYEE LOGIN`, `ADMIN LOGIN`, `REGISTER`).
- **Duty Punch System**:
  - **Duty IN**: Live camera face capture + server-side cosine descriptor matching, duplicate IN prevention.
  - **Duty OUT**: Uppercase SP Number validation + employee name confirmation popup + overnight Shift C cross-midnight linking.
- **Public Employee Registration**: Real-time SP Number verification with green indicator, phone & password validation, mandatory face capture, admin approval lifecycle.
- **Shift Management**: Preserves Shifts `A` (06:00–14:00), `B` (14:00–22:00), `C` (22:00–06:00 overnight), `G` (09:00–17:00), `OFF`, and `LEAVE`.
- **Attendance Calendar**: Leap-year aware monthly/yearly view with OFF days highlighted in **red**, shift totals, and interactive Admin editing.
- **Admin Dashboard**: Live PostgreSQL KPIs, pending registration & duty approvals, paginated employee master (300+ scale), Excel `.xlsx` bulk import preview & transactional import, soft-deactivation, safety pass management, immutable audit logs, and verified Admin→Employee personal dashboard linking.
- **Reports & Analytics**: Designation-wise horizontal comparison chart, employee-wise summary, **Continuous Duty (6+ consecutive days)** detection, OFF/Leave reports, and real **Excel (`.xlsx`)** & **PDF (`.pdf`)** exports.
- **Android APK (Capacitor 7)**: `com.dutymanagement.system` with automated GitHub Actions Gradle APK build and bundled offline fallback.

## Environment Variables

Copy `.env.example` to `.env.local` and set:

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Independent Supabase PostgreSQL connection string |
| `AUTH_SECRET` | Yes (Prod) | Cryptographically random secret (32+ chars) |
| `ADMIN_DEFAULT_USERNAME` | Optional | Default `ADMIN01` |
| `ADMIN_DEFAULT_PASSWORD` | Yes (Bootstrap) | Initial admin password used once when `admin_users` is empty |
| `NEXT_PUBLIC_SUPABASE_URL` | Optional | Supabase project URL for Storage |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Optional | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional (Server only) | Supabase service role key for private Storage buckets |
| `CAPACITOR_SERVER_URL` | Yes (APK CI) | HTTPS API origin for the bundled Android app |

## Local Development

```bash
npm install
npm run db:push
npm run dev
```

## Database Migration (Supabase)

Either run `npm run db:push` with `DATABASE_URL` set, or execute [`drizzle/0001_initial_schema.sql`](drizzle/0001_initial_schema.sql) in your independent Supabase project's SQL Editor.

## Android APK Build (GitHub Actions)

1. Verify the approved backend HTTPS origin and API compatibility.
2. In your GitHub repository: **Settings → Secrets and variables → Actions → Variables**, add `CAPACITOR_SERVER_URL` = your live HTTPS Vercel URL.
3. The manual Android workflow builds a signed release and supports publication. For local development use the debug instructions below.

## Android local launch (Phase 2.2)

### Runtime behavior

The WebView opens the packaged home page. The web build still uses Next.js.
The Android shell includes the public prerender, Next.js static chunks (including
lazy imports), styles, fonts, icons, fallback and model files. API handlers and
user records stay on the server. Rebuild the APK to distribute frontend changes.

Capacitor Android 7.6.11 uses the configured HTTPS hostname as the local
document origin when `server.url` is absent. This preserves the origin of
relative API calls and cookies. In the installed Android sources, see
`Bridge.loadWebView`, `CapConfig.deserializeConfig` and
`WebViewLocalServer.handleLocalRequest`. The Android-specific
`server.html5mode: false` keeps the root local and lets ordinary extensionless
API requests fall through to WebView networking. Recheck this behavior on
Capacitor upgrades. Paths containing dots or Range requests have separate
asset handling in Capacitor. Review routing before adding such APIs.

A session check, ads and Android version checks can still request the network
after launch. Authentication, server operations and private data require a
working backend. There is no offline login, write queue or synchronization.
Employee and administrator login have a 15-second timeout. Rejection, timeout
and unconfirmed responses keep the form open with its existing values and show
an error in the existing notice. A timeout cannot establish whether the server
finished processing a request.

### Local face runtime and network observations

Android loads the pinned MediaPipe Tasks Vision 1.3.0 default JS loader and WASM
binary from `/models/mediapipe/wasm`. The build verifies the package against the
lockfile and checks both SHA-256 hashes. Review the resolver and pins before
upgrading. The browser retains the CDN sources. The GPU, CPU and TinyFaceDetector
fallback order, model files, thresholds and liveness checks are unchanged.

A Chromium harness reproduced a POST to `https://odml.pa.googleapis.com/v1/log`
when initializing and closing the pinned FaceLandmarker without a camera.
The dependency's logger can flush on a timer or close. The test intercepted the
request without forwarding it or logging payloads. Local initialization succeeded
even with external requests blocked. The offline content security policy (CSP)
blocked outbound connections in the test. Local WASM alone does not disable
logging in other builds. Recheck WebView traffic on a device before drawing
conclusions about Android network behavior.

### Windows offline debug build

Use a clean copy of this feature branch including Phase 2.2. Use a short local
path and a clean PowerShell session without service credentials. Install Git,
Node.js 24, JDK 21 and the [Android command-line tools](https://developer.android.com/studio#command-line-tools-only).
Extract the SDK tools so that `cmdline-tools\latest\bin\sdkmanager.bat`
exists under your SDK root. Android Studio, Bash, GNU sed and a separate Gradle
installation are unnecessary. From the repository root, substitute your actual
JDK and SDK locations. Review SDK license prompts locally.

```powershell
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = 'C:\Java\jdk-21'
$env:ANDROID_HOME = 'C:\Android\Sdk'
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
node.exe --version
javac.exe -version
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" "--sdk_root=$env:ANDROID_HOME" "platforms;android-35" "build-tools;35.0.0" "platform-tools"
if ($LASTEXITCODE -ne 0) { throw 'SDK setup failed' }
.\scripts\build-offline-debug.ps1
```

The script checks the branch and target, sets the reserved offline origin for
this process, installs locked npm packages if `node_modules` is absent, builds
the shell, prepares Capacitor, runs archive tests and invokes the debug wrapper.
Use `.\scripts\build-offline-debug.ps1 -ShellOnly` to skip Android assembly.
If PowerShell blocks scripts, follow your organization's signing policy.
No automatic installation, upload or release tasks are included. The wrapper
uses the generated Gradle wrapper JAR and the Build Tools apksigner JAR via
Java. A debug-only Gradle init script selects Build Tools 35.0.0 and refuses a
signer outside the isolated Android home. All build dependencies still need
to be obtainable on the **host**. Do not supply signing or Firebase secrets.

Only use the output if the script finishes with `Verified local debug APK`.
Check that the SHA-256 matches the printed value. Inspect the compiled
manifest, packaged version, permissions and signature independently if desired.

```powershell
$apk = 'android\app\build\outputs\apk\debug\app-debug.apk'
$tools = "$env:ANDROID_HOME\build-tools\35.0.0"
Get-FileHash -Algorithm SHA256 $apk
& "$tools\apksigner.bat" verify --verbose --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'Invalid signature' }
& "$tools\aapt2.exe" dump badging $apk
& "$tools\aapt2.exe" dump permissions $apk
& "$tools\aapt2.exe" dump xmltree $apk --file AndroidManifest.xml
```

Expected debug metadata is `com.dutymanagement.system`, versionName `1.0`,
versionCode `1`, debuggable, one fresh Android Debug signer, CAMERA present,
INTERNET absent. A failed run may leave an old or unverified file. Never install
such a file. Production version assignment and release signing stay separate.

### Why an offline HTTPS origin can work

The offline document origin is `https://offline.invalid/`. Capacitor intercepts
requests in-process. It opens `assets/public/index.html` at the root and loads
local files such as scripts, CSS, fonts, models and WASM through Android assets.
No listening HTTPS server, DNS resolution or certificate is needed for those
intercepted responses. The packaged `offline.html` handles main-frame errors
and retries the local root. Failed API subrequests do not trigger this fallback.

Without INTERNET, [WebSettings](https://developer.android.com/reference/android/webkit/WebSettings#getBlockNetworkLoads())
defaults to blocking network loads. In the reviewed upstream Chromium WebView
[network helper](https://chromium.googlesource.com/chromium/src/+/main/android_webview/browser/network_service/net_helpers.cc),
blocked network loads apply cache-only flags to HTTPS. The
[request loader](https://chromium.googlesource.com/chromium/src/+/main/android_webview/browser/network_service/aw_proxying_url_loader_factory.cc)
still dispatches interception for ordinary HTTPS requests. Capacitor supplies
the streams directly, so a preexisting HTTP cache entry is not required by this
source path. The debug manifest removes INTERNET from lower-priority manifests.
The APK verifier checks the compiled manifest for the actual result.

The PowerShell shell-only run and offline Chromium tests were exercised on
Linux. Android assembly, Windows execution and a real WebView cold start still
require validation. If a device fails to launch, stop and preserve the missing
INTERNET permission. Record the OS, WebView provider/version, requested path
and error code without personal data. Check intercept callbacks and response
types before proposing changes. Do not swap in a remote URL or enable networking.

### Isolated offline debug build

Use a clean local checkout of the feature branch with no environment files,
credentials, Firebase configuration, signing customizations or existing Android
project. Skip the database setup and release workflow above. The wrapper rejects
credential bindings and mismatched targets. Use a clean shell with Node 24,
Python Playwright and Chromium for the optional browser tests. For assembly, set `JAVA_HOME` to a
JDK 21 installation and `ANDROID_HOME` to an Android SDK with platform 35,
Build Tools 35.0.0 and platform-tools. Dependency downloads and Next.js font
fetching may need internet on the build host. The cloud tests used local font
responses. The offline restriction applies to the debug app.

```bash
export DMS_ANDROID_TARGET=offline
export CAPACITOR_SERVER_URL=https://offline.invalid
npm ci
npm run build:offline-shell
# Only on first use, when android/ is absent
npm run android:add
npm run android:sync
npm run typecheck
npm run lint
node --test scripts/test-android-shell.mjs
python scripts/test-offline-shell.py android/app/src/main/assets/public
python scripts/test-local-mediapipe.py
npm run android:debug
```

The shell build replaces `build/offline-shell/`. The wrapper refreshes generated
native files, adds a debug-only manifest overlay removing INTERNET, and checks
staged HTML, chunks, styles, fonts, model files and WASM. It runs only
`:app:assembleDebug` with a fresh Android user home, then verifies the package
ID, debuggable flag, permissions, certificate and exact shell bytes. It expects
the SDK's generated debug key and rejects the permanent certificate. Do not use
an APK from an unsuccessful run. No upload step is included.

### Separate online integration target

Only with an approved isolated test backend, private DNS and trusted HTTPS,
set `DMS_ANDROID_TARGET=integration` and
`CAPACITOR_SERVER_URL=https://dms-integration.test`. Rebuild the shell and use
the wrapper in a separate clean project. This mode retains INTERNET and omits
the offline CSP. The offline-only tests above expect the offline target.
Never route the integration hostname to production. No Firebase configuration
is provisioned, so push registration requires separate review. Neither target
uses the GitHub release workflow. Existing main release checks still apply and
the release origin is restricted to the project's canonical production host.

### Testing on an isolated phone

Use a fresh emulator or dedicated phone without the production app. The package
ID is shared and a fresh debug certificate is created per assembly. Never
uninstall a user's app or bypass a signature mismatch.

1. After successful verification, enable USB debugging and authorize the test
   computer. Check `adb devices` for exactly one test device and run
   `adb shell pm list packages -u com.dutymanagement.system`.
   Stop if the package is present. Disable Wi-Fi and mobile data and enable
   airplane mode before first launch.
2. Run `adb install -R android/app/build/outputs/apk/debug/app-debug.apk`.
   Uppercase `-R` forbids replacement. Stop if unsupported or unsuccessful. Open
   the app, check all four actions, and navigate to both login screens.
   Use only synthetic inputs. Check errors, retained values and no dashboard.
3. Open Register and tap Capture. Check camera permission and local model
   loading without submitting anything. Retest after force-stop and reboot.
   Verify that the WebView can intercept local HTTPS assets without INTERNET.
   Inspect network traffic without recording personal data or credentials.
4. Successful login, logout, session restoration and online API behavior require
   the separate integration build. Never use real production data for checks.

### Phase 2.2 rollback

After approval, revert only the Phase 2.2 commit on the feature branch.
Use a fresh generated Android project for the restored Phase 2.1 scripts.
There is no data or signing migration.

### Historical Phase 2.1 rollback

After approval, revert only the Phase 2.1 commit with a new commit on this
feature branch, preserving `7e03b23` and `a68a612`. Regenerate the ignored
Android project and shell in a clean test checkout. No database or production
signing rollback is needed.

### Historical Phase 2 review record

| File | Change |
|---|---|
| `README.md` | Phase 2 scope, checks and rollback |
| `capacitor.config.ts` | Local web directory and HTTPS origin with no remote startup URL |
| `scripts/build-offline-shell.mjs` | Stable generated directory and packaged models |
| `public/offline.html` | Retry opens the local root |
| `android-native/prepare.sh` | Reuses native preparation previously embedded in CI |
| `package.json` | Android sync applies preparation and checks the assets |
| `.github/workflows/android-apk.yml` | Build before Capacitor add, retain models and verify synced files |
| `scripts/detect-apk-changes.mjs` | Rebuild for bundled frontend inputs |
| `scripts/verify-android-shell.mjs` | Check local launch config and exact file contents in sync output or APK |
| `scripts/verify-release-apk.mjs` | Verify packaged shell and API origin alongside existing release checks |
| `scripts/test-android-shell.mjs` | ZIP fixture checks for missing chunks and incorrect startup settings |
| `scripts/test-offline-shell.py` | Fresh browser contexts with blocked and stalled API requests |

Generated `android/`, `.next/` and `build/` are ignored. No release keys,
database changes or production services are needed for these local checks.

### Validation on the Phase 2 development machine

- Webpack build and static generation passed (11 pages). Existing warnings
  concerned face-api dynamic dependencies and deprecated preferredRegion.
- Capacitor add and sync passed. All 112 build files matched the staged
  Android assets. Five Capacitor plugins, native Java sources, FileProvider
  XML, package ID and required permissions were checked.
- Chromium at 360 × 800 rendered the four actions and navigated to employee
  and administrator login and back with failed or stalled APIs. The session
  request stayed pending through navigation in the stall case.
- The archive fixture passed and rejected remote startup, SPA fallback and
  missing chunks. This fixture contains only assets, not Android executable code.
- Type checking, lint, workflow YAML parsing, Bash syntax and detector examples
  (frontend rebuild versus API-only change) passed. CI was not dispatched.
- No installed Android SDK, Java compiler, ADB, emulator or connected test
  device was available. APK assembly, final APK contents, Android WebView
  behavior, native camera and biometric processing, sign-in, push, updater,
  sharing and server-backed workflows remain unverified.

### Historical Phase 2 device checklist

1. Install a debug build on a fresh isolated device. Disable networking before
   first launch. Verify the four actions and navigation, then repeat after
   force-stop, cache clearing and reboot. Confirm no remote document is needed.
2. With the backend unavailable, verify login and operations cannot report
   success. Test reconnection and normal authentication against an approved
   test backend, including session restoration, logout and real API responses.
3. Check camera permission, recognition, shift workflows, downloads, sharing,
   back navigation, push and update checking. Compare screens to the baseline.
   Verify the actual built APK with the matching shell directory.

### Historical Phase 2 rollback

After review, revert only the Phase 2 commit with a new revert commit on this
feature branch. Keep Phase 1 (`a68a612`) intact. Regenerate an isolated Android
project using the restored configuration and prior native preparation steps.
Verify the prior remote startup behavior and rerun Phase 1 browser checks.
The shell changes have no database or signing migration to reverse. No installed
production app was changed.
