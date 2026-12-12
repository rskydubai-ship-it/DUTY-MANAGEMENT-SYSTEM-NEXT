package com.dutymanagement.system;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Capacitor 7 Android APK Updater Plugin for Duty Management System.
 *
 * Security invariants enforced in native Java (never bypassed by JS):
 *   1. Package ID pinned strictly to `com.dutymanagement.system`.
 *   2. Signing certificate SHA-256 pinned strictly to the permanent release key:
 *      C5:76:1E:94:83:2B:42:F4:63:D8:A2:FA:72:95:75:62:F6:23:C4:9E:CE:74:E7:39:E3:8A:F8:D6:8E:21:62:C2
 *   3. HTTPS-only downloads (redirect downgrades to HTTP are rejected).
 *   4. SHA-256 file checksum + PackageManager archive inspection + certificate match
 *      verified before caching AND re-verified right before opening Android's installer.
 *   5. Uses Android's official Package Installer via FileProvider (no silent install,
 *      no permission bypass, never deletes existing app).
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String EXPECTED_PACKAGE_ID = "com.dutymanagement.system";
    private static final String PINNED_CERT_SHA256_HEX =
        "c5761e94832b42f463d8a2fa72957562f623c49ece74e739e38af8d68e2162c2";
    private static final String UPDATES_SUBDIR = "apk-updates";
    private static final String VERIFIED_APK_NAME = "verified-update.apk";
    private static final String PARTIAL_APK_NAME = "pending-update.apk.part";
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 45_000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private volatile String lastVerifiedSha256 = null;

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo pkgInfo = getInstalledPackageInfo(pm, ctx.getPackageName());
            long versionCode = PackageInfoCompat.getLongVersionCode(pkgInfo);
            String versionName = pkgInfo.versionName != null ? pkgInfo.versionName : "0.0.0";
            String certHex = extractPrimaryCertSha256Hex(pkgInfo);

            JSObject ret = new JSObject();
            ret.put("packageName", pkgInfo.packageName);
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            ret.put("signingCertSha256", formatColons(certHex));
            ret.put("matchesPinnedReleaseCert", PINNED_CERT_SHA256_HEX.equals(certHex));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to inspect installed Android package info: " + e.getMessage());
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            granted = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
                return;
            } catch (Exception e) {
                call.reject("Unable to open Android Unknown App Sources settings: " + e.getMessage());
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndVerifyApk(PluginCall call) {
        final String downloadUrl = call.getString("downloadUrl", "").trim();
        final String expectedSha256 = normalizeHex(call.getString("expectedSha256", ""));
        final String requestedCertSha256 = normalizeHex(call.getString("expectedCertSha256", ""));
        final String expectedPackageId = call.getString("expectedPackageId", EXPECTED_PACKAGE_ID).trim();

        if (!downloadUrl.toLowerCase(Locale.US).startsWith("https://")) {
            call.reject("APK download URL must use HTTPS.", "INVALID_URL");
            return;
        }
        if (expectedSha256.length() != 64) {
            call.reject("Valid 64-character SHA-256 checksum is required.", "INVALID_SHA256");
            return;
        }
        if (!EXPECTED_PACKAGE_ID.equals(expectedPackageId)) {
            call.reject("Unexpected package ID requested.", "PACKAGE_ID_MISMATCH");
            return;
        }
        if (!requestedCertSha256.isEmpty() && !PINNED_CERT_SHA256_HEX.equals(requestedCertSha256)) {
            call.reject(
                "Update blocked: signing certificate fingerprint does not match the approved permanent certificate.",
                "SIGNATURE_MISMATCH"
            );
            return;
        }

        cancelRequested.set(false);
        executor.execute(() -> {
            File updatesDir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                call.reject("Unable to create local update cache directory.", "STORAGE_ERROR");
                return;
            }

            File partFile = new File(updatesDir, PARTIAL_APK_NAME);
            File verifiedFile = new File(updatesDir, VERIFIED_APK_NAME);
            safeDelete(partFile);
            safeDelete(verifiedFile);
            lastVerifiedSha256 = null;

            try {
                // 1. Stream HTTPS download with live progress events
                downloadHttpsToFile(downloadUrl, partFile);

                if (cancelRequested.get()) {
                    safeDelete(partFile);
                    call.reject("Download cancelled by user.", "DOWNLOAD_CANCELLED");
                    return;
                }

                // 2. Verify cryptographic SHA-256 file checksum
                String actualFileSha256 = computeFileSha256Hex(partFile);
                if (!expectedSha256.equals(actualFileSha256)) {
                    safeDelete(partFile);
                    call.reject(
                        "Downloaded APK failed SHA-256 integrity verification. Please retry.",
                        "SHA256_MISMATCH"
                    );
                    return;
                }

                // 3. Inspect downloaded APK package ID, versionCode, and signing certificate
                VerificationResult v = verifyApkArchive(partFile);
                if (!v.valid) {
                    safeDelete(partFile);
                    call.reject(v.errorMessage, v.errorCode);
                    return;
                }

                // 4. Promote verified file atomically
                if (!partFile.renameTo(verifiedFile)) {
                    safeDelete(partFile);
                    call.reject("Unable to finalize verified APK file.", "STORAGE_ERROR");
                    return;
                }
                lastVerifiedSha256 = actualFileSha256;

                JSObject ret = new JSObject();
                ret.put("verified", true);
                ret.put("packageName", v.packageName);
                ret.put("versionName", v.versionName);
                ret.put("versionCode", v.versionCode);
                ret.put("sha256", actualFileSha256);
                ret.put("certSha256", formatColons(v.certSha256Hex));
                ret.put("installedCertMatches", v.installedCertMatches);
                ret.put("requiresReinstallMigration", !v.installedCertMatches);
                call.resolve(ret);
            } catch (IOException e) {
                safeDelete(partFile);
                call.reject("APK download failed: " + e.getMessage(), "DOWNLOAD_FAILED");
            } catch (Exception e) {
                safeDelete(partFile);
                call.reject("APK verification error: " + e.getMessage(), "VERIFICATION_FAILED");
            }
        });
    }

    @PluginMethod
    public void installVerifiedApk(PluginCall call) {
        try {
            Context ctx = getContext();
            File verifiedFile = new File(new File(ctx.getCacheDir(), UPDATES_SUBDIR), VERIFIED_APK_NAME);
            if (!verifiedFile.exists() || verifiedFile.length() == 0) {
                call.reject("No verified APK is ready to install. Please download again.", "APK_MISSING");
                return;
            }

            // TOCTOU protection: re-verify SHA-256 and pinned certificate immediately before launch
            String currentSha256 = computeFileSha256Hex(verifiedFile);
            if (lastVerifiedSha256 == null || !lastVerifiedSha256.equals(currentSha256)) {
                safeDelete(verifiedFile);
                call.reject("Cached APK integrity changed. Please download again.", "SHA256_MISMATCH");
                return;
            }

            VerificationResult v = verifyApkArchive(verifiedFile);
            if (!v.valid) {
                safeDelete(verifiedFile);
                call.reject(v.errorMessage, v.errorCode);
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !ctx.getPackageManager().canRequestPackageInstalls()) {
                JSObject ret = new JSObject();
                ret.put("launched", false);
                ret.put("permissionRequired", true);
                call.resolve(ret);
                return;
            }

            Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                verifiedFile
            );

            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            if (installIntent.resolveActivity(ctx.getPackageManager()) == null) {
                call.reject(
                    "Android Package Installer is unavailable on this device.",
                    "INSTALLER_UNAVAILABLE"
                );
                return;
            }

            ctx.startActivity(installIntent);
            JSObject ret = new JSObject();
            ret.put("launched", true);
            ret.put("permissionRequired", false);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to launch Android installer: " + e.getMessage(), "INSTALLER_ERROR");
        }
    }

    private void downloadHttpsToFile(String initialUrl, File outFile) throws IOException {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;

        try {
            for (int redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
                if (!currentUrl.toLowerCase(Locale.US).startsWith("https://")) {
                    throw new IOException("Refused non-HTTPS redirect during APK download.");
                }

                URL url = new URL(currentUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setRequestProperty("User-Agent", "DutyManagementSystem-AndroidUpdater");

                int status = conn.getResponseCode();
                if (status == HttpURLConnection.HTTP_MOVED_PERM ||
                    status == HttpURLConnection.HTTP_MOVED_TEMP ||
                    status == HttpURLConnection.HTTP_SEE_OTHER ||
                    status == 307 ||
                    status == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.trim().isEmpty()) {
                        throw new IOException("Redirect response missing Location header.");
                    }
                    currentUrl = new URL(url, location).toString();
                    continue;
                }

                if (status != HttpURLConnection.HTTP_OK) {
                    throw new IOException("Server returned HTTP " + status);
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                long lastEmitAt = 0L;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buffer = new byte[16_384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            return;
                        }
                        out.write(buffer, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitAt >= 180 || (totalBytes > 0 && downloaded >= totalBytes)) {
                            lastEmitAt = now;
                            emitDownloadProgress(downloaded, totalBytes);
                        }
                    }
                    out.flush();
                }

                emitDownloadProgress(downloaded, totalBytes > 0 ? totalBytes : downloaded);
                return;
            }
            throw new IOException("Too many redirects while downloading APK.");
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void emitDownloadProgress(long downloadedBytes, long totalBytes) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        int percent = totalBytes > 0
            ? (int) Math.min(100, Math.round((downloadedBytes * 100.0) / totalBytes))
            : -1;
        payload.put("percent", percent);
        notifyListeners("downloadProgress", payload);
    }

    private static class VerificationResult {
        boolean valid;
        String errorCode;
        String errorMessage;
        String packageName;
        String versionName;
        long versionCode;
        String certSha256Hex;
        boolean installedCertMatches;
    }

    @SuppressWarnings("deprecation")
    private VerificationResult verifyApkArchive(File apkFile) throws Exception {
        VerificationResult res = new VerificationResult();
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();

        PackageInfo installedInfo = getInstalledPackageInfo(pm, ctx.getPackageName());
        long installedVersionCode = PackageInfoCompat.getLongVersionCode(installedInfo);
        String installedCertHex = extractPrimaryCertSha256Hex(installedInfo);

        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? (PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES)
            : PackageManager.GET_SIGNATURES;

        PackageInfo archiveInfo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? pm.getPackageArchiveInfo(
                apkFile.getAbsolutePath(),
                PackageManager.PackageInfoFlags.of(flags)
            )
            : pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), flags);
        if (archiveInfo == null) {
            res.valid = false;
            res.errorCode = "INVALID_APK";
            res.errorMessage = "Downloaded file is not a valid Android APK package.";
            return res;
        }

        if (!EXPECTED_PACKAGE_ID.equals(archiveInfo.packageName)) {
            res.valid = false;
            res.errorCode = "PACKAGE_ID_MISMATCH";
            res.errorMessage = "Downloaded APK package ID does not match Duty Management System.";
            return res;
        }

        long archiveVersionCode = PackageInfoCompat.getLongVersionCode(archiveInfo);
        if (archiveVersionCode <= installedVersionCode) {
            res.valid = false;
            res.errorCode = "VERSION_NOT_NEWER";
            res.errorMessage =
                "Downloaded APK version (" + archiveVersionCode +
                ") is not newer than installed version (" + installedVersionCode + ").";
            return res;
        }

        String archiveCertHex = extractPrimaryCertSha256Hex(archiveInfo);
        if (archiveCertHex.isEmpty() || !PINNED_CERT_SHA256_HEX.equals(archiveCertHex)) {
            res.valid = false;
            res.errorCode = "SIGNATURE_MISMATCH";
            res.errorMessage =
                "Security check failed: downloaded APK signing certificate does not match the approved permanent certificate. Installation blocked.";
            return res;
        }

        res.valid = true;
        res.packageName = archiveInfo.packageName;
        res.versionName = archiveInfo.versionName != null ? archiveInfo.versionName : String.valueOf(archiveVersionCode);
        res.versionCode = archiveVersionCode;
        res.certSha256Hex = archiveCertHex;
        res.installedCertMatches = PINNED_CERT_SHA256_HEX.equals(installedCertHex);
        return res;
    }

    @SuppressWarnings("deprecation")
    private PackageInfo getInstalledPackageInfo(PackageManager pm, String packageName)
        throws PackageManager.NameNotFoundException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return pm.getPackageInfo(
                packageName,
                PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES)
            );
        }
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
        return pm.getPackageInfo(packageName, flags);
    }

    @SuppressWarnings("deprecation")
    private String extractPrimaryCertSha256Hex(PackageInfo pkgInfo) throws NoSuchAlgorithmException {
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pkgInfo.signingInfo != null) {
            SigningInfo info = pkgInfo.signingInfo;
            signatures = info.hasMultipleSigners()
                ? info.getApkContentsSigners()
                : info.getSigningCertificateHistory();
            if (signatures == null || signatures.length == 0) {
                signatures = info.getApkContentsSigners();
            }
        }
        if ((signatures == null || signatures.length == 0) && pkgInfo.signatures != null) {
            signatures = pkgInfo.signatures;
        }

        if (signatures == null || signatures.length == 0 || signatures[0] == null) {
            return "";
        }

        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(signatures[0].toByteArray());
        return toHex(digest);
    }

    private String computeFileSha256Hex(File file) throws IOException, NoSuchAlgorithmException {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buf = new byte[16_384];
            int read;
            while ((read = in.read(buf)) != -1) {
                md.update(buf, 0, read);
            }
        }
        return toHex(md.digest());
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static String normalizeHex(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^a-fA-F0-9]", "").toLowerCase(Locale.US);
    }

    private static String formatColons(String hex) {
        if (hex == null || hex.length() != 64) return "";
        String upper = hex.toUpperCase(Locale.US);
        StringBuilder sb = new StringBuilder(95);
        for (int i = 0; i < 64; i += 2) {
            if (i > 0) sb.append(':');
            sb.append(upper, i, i + 2);
        }
        return sb.toString();
    }

    private static void safeDelete(File file) {
        if (file != null && file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    @Override
    protected void handleOnDestroy() {
        cancelRequested.set(true);
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
