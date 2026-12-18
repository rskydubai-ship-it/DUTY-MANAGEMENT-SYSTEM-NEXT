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

## Android local launch (Phase 2)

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
Face model files are packaged. The existing MediaPipe runtime can still request
WASM from a CDN when camera features are used. No recognition rules changed.

### Local reproduction

Use a clean generated Android project, Node 24, npm dependencies, Bash and GNU
sed. Preserve native customizations before running sync. The preparation script
refreshes generated icons, permissions, updater Java and FileProvider paths.
The example uses a reserved test hostname with no working API. Use an approved
test backend for integration testing. Only a bare default-port HTTPS origin is
supported. In this cloud environment source `/workspace/.dms/local.sh` first
for the offline font configuration.

```bash
export CAPACITOR_SERVER_URL=https://offline.invalid
npm run build:offline-shell
# Only if android/ does not exist
npm run android:add
npm run android:sync
node --test scripts/test-android-shell.mjs
python scripts/test-offline-shell.py android/app/src/main/assets/public
npm run typecheck
npm run lint
```

The shell build replaces generated `build/offline-shell/`. Keep the same build
directory for archive verification. The Python test needs Playwright and Chromium.
With an authorized Android SDK 35, build-tools 35.0.0 and JDK 21, a debug-only
check from a fresh local project is:

```bash
(cd android && ./gradlew :app:assembleDebug)
node scripts/verify-android-shell.mjs android/app/build/outputs/apk/debug/app-debug.apk
```

Use a separate test device or emulator. The package ID matches production and
a debug signature cannot replace the signed app. Never uninstall a user's app
to run this test. Push integration needs its own approved Firebase test setup.
Do not use the release workflow for local tests.

### Review record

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

### Required device checks before release

1. Install a debug build on a fresh isolated device. Disable networking before
   first launch. Verify the four actions and navigation, then repeat after
   force-stop, cache clearing and reboot. Confirm no remote document is needed.
2. With the backend unavailable, verify login and operations cannot report
   success. Test reconnection and normal authentication against an approved
   test backend, including session restoration, logout and real API responses.
3. Check camera permission, recognition, shift workflows, downloads, sharing,
   back navigation, push and update checking. Compare screens to the baseline.
   Verify the actual built APK with the matching shell directory.

### Rollback

After review, revert only the Phase 2 commit with a new revert commit on this
feature branch. Keep Phase 1 (`a68a612`) intact. Regenerate an isolated Android
project using the restored configuration and prior native preparation steps.
Verify the prior remote startup behavior and rerun Phase 1 browser checks.
The shell changes have no database or signing migration to reverse. No installed
production app was changed.
