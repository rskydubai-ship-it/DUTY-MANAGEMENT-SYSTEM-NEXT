package com.dutymanagement.system;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/**
 * Custom Capacitor 7 MainActivity registering the native AppUpdaterPlugin
 * while preserving all existing WebView, Camera/Face Recognition, Share, and
 * Filesystem behaviors untouched.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
