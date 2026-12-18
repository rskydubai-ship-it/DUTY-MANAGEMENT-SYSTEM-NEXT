#!/usr/bin/env bash
# Apply the same native sources, icons and permissions to generated debug
# and release projects. Signing and Firebase provisioning remain CI-only.
set -euo pipefail
cd "$(dirname "$0")/.."
test -f android/app/src/main/AndroidManifest.xml
for density in mipmap-mdpi mipmap-hdpi mipmap-xhdpi mipmap-xxhdpi mipmap-xxxhdpi; do
  if [ -d "assets/android-icons/$density" ]; then
    mkdir -p "android/app/src/main/res/$density"
    rm -f "android/app/src/main/res/$density/ic_launcher"*.webp
    cp -f "assets/android-icons/$density/"*.png "android/app/src/main/res/$density/"
  fi
done
mkdir -p android/app/src/main/res/values
if grep -q 'name="ic_launcher_background"' android/app/src/main/res/values/*.xml 2>/dev/null; then
  sed -i -E 's|(<color name="ic_launcher_background">)[^<]*(</color>)|\1#1D2D44\2|g' android/app/src/main/res/values/*.xml
else
  printf '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1D2D44</color>\n</resources>\n' > android/app/src/main/res/values/ic_launcher_background.xml
fi

# 1. Copy custom native Java classes (MainActivity + AppUpdaterPlugin)
mkdir -p android/app/src/main/java/com/dutymanagement/system
cp -f android-native/java/com/dutymanagement/system/MainActivity.java android/app/src/main/java/com/dutymanagement/system/MainActivity.java
cp -f android-native/java/com/dutymanagement/system/AppUpdaterPlugin.java android/app/src/main/java/com/dutymanagement/system/AppUpdaterPlugin.java

# 2. Copy FileProvider XML (preserves Camera/PDF/Share + adds apk-updates cache path)
mkdir -p android/app/src/main/res/xml
cp -f android-native/res/xml/file_paths.xml android/app/src/main/res/xml/file_paths.xml

# 3. Ensure required Android permissions (including REQUEST_INSTALL_PACKAGES & Android 13+ POST_NOTIFICATIONS)
MANIFEST="android/app/src/main/AndroidManifest.xml"
if ! grep -q "android.permission.CAMERA" "$MANIFEST"; then
  sed -i 's|<uses-permission android:name="android.permission.INTERNET" />|<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />|' "$MANIFEST"
else
  if ! grep -q "android.permission.REQUEST_INSTALL_PACKAGES" "$MANIFEST"; then
    sed -i 's|<uses-permission android:name="android.permission.INTERNET" />|<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />|' "$MANIFEST"
  fi
  if ! grep -q "android.permission.POST_NOTIFICATIONS" "$MANIFEST"; then
    sed -i 's|<uses-permission android:name="android.permission.INTERNET" />|<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />|' "$MANIFEST"
  fi
fi
if ! grep -q "android:requestLegacyExternalStorage" "$MANIFEST"; then
  sed -i 's|android:allowBackup="true"|android:allowBackup="true"\n        android:requestLegacyExternalStorage="true"|' "$MANIFEST"
fi
if ! grep -q "com.google.firebase.messaging.default_notification_channel_id" "$MANIFEST"; then
  sed -i 's|</application>|    <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="dms_admin_approvals" />\n        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@mipmap/ic_launcher" />\n    </application>|' "$MANIFEST"
fi
