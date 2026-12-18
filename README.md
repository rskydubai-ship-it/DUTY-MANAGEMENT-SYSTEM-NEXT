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
| `CAPACITOR_SERVER_URL` | Yes (APK CI) | Live HTTPS Vercel production URL |

## Local Development

```bash
npm install
npm run db:push
npm run dev
```

## Database Migration (Supabase)

Either run `npm run db:push` with `DATABASE_URL` set, or execute [`drizzle/0001_initial_schema.sql`](drizzle/0001_initial_schema.sql) in your independent Supabase project's SQL Editor.

## Android APK Build (GitHub Actions)

1. Deploy this repository to Vercel and verify the live HTTPS URL.
2. In your GitHub repository: **Settings → Secrets and variables → Actions → Variables**, add `CAPACITOR_SERVER_URL` = your live HTTPS Vercel URL.
3. Run the **Build Duty Management System Android APK** workflow from the **Actions** tab and download `DutyManagementSystem-debug-apk`.

## Offline landing screen prototype

From the repository root, run `npm run build:offline-shell` using the development
build environment. The last line prints a fresh directory under `build/`.
Run `python scripts/test-offline-shell.py build/offline-shell-XXXXXX` with
that directory name, Python Playwright and Chromium installed.

The test serves the generated assets from disk in a fresh mobile browser context,
blocks API calls and fails on external HTTP requests. It checks landing actions,
employee login navigation and return to home. The packaging script depends on
Next.js prerender output paths, so rerun this test after framework upgrades.

This prototype leaves Capacitor and release packaging unchanged. It does not
provide offline authentication, biometric processing, employee data or queued
writes. Do not use this output as a release APK web directory.
