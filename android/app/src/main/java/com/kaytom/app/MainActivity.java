package com.kaytom.app;

import android.Manifest;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "KAYTOM_MEDIA";

    private PermissionRequest pendingCaptureRequest;
    private String[] pendingCaptureResources = new String[0];
    private String pendingGeoOrigin = "";
    private GeolocationPermissions.Callback pendingGeoCallback;

    private final ActivityResultLauncher<String[]> captureLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onCapturePermissionsResult);

    private final ActivityResultLauncher<String[]> locationLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onLocationPermissionsResult);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Yalnizca debug derlemesinde WebView'u Chrome DevTools ile incelemeye
        // izin ver; yayin (release) derlemesinde uzaktan hata ayiklama kapali kalir.
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) {
            WebView.setWebContentsDebuggingEnabled(true);
            Log.i(TAG, "WebView remote debugging enabled (debug build)");
        }
        // Capacitor eklentileri Bridge olusturulmadan once kaydedilir; cap sync
        // capacitor.plugins.json dosyasini yeniden urettigi icin yerel eklentiyi
        // burada register etmek zorunludur.
        registerPlugin(KaytomPermissionsPlugin.class);
        registerPlugin(KaytomNetworkPlugin.class);
        registerPlugin(KaytomRelayPlugin.class);
        registerPlugin(KaytomPushPlugin.class);
        super.onCreate(savedInstanceState);

        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;

        WebSettings settings = bridge.getWebView().getSettings();
        // Android WebView varsayilan olarak kullanici hareketi olmadan medya
        // oynatmayi engeller; uzak ses/videonun otomatik baslamasi icin acilir.
        settings.setMediaPlaybackRequiresUserGesture(false);
        // Harici https:// ve wss:// baglantilarina (Tomkay bulut rolesi,
        // MQTT brokerlari, TURN) izin ver. Ag yuklemeleri engellenmemeli;
        // localStorage/IndexedDB tabanli oturum ve kimlik verisi korunmali.
        settings.setBlockNetworkLoads(false);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                final String[] resources = request.getResources();
                List<String> missing = new ArrayList<>();
                for (String resource : resources) {
                    String permission = androidPermissionFor(resource);
                    if (permission != null && !isGranted(permission)) missing.add(permission);
                }
                if (missing.isEmpty()) {
                    Log.i(TAG, "Web capture granted: " + String.join(",", resources));
                    request.grant(resources);
                    return;
                }
                // Web izni otomatik vermek OS izni reddedildiginde getUserMedia'yı
                // yine basarisiz yapar. Eksik Android izinlerini isteyip sonra ver.
                pendingCaptureRequest = request;
                pendingCaptureResources = resources;
                captureLauncher.launch(missing.toArray(new String[0]));
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(
                    final String origin, final GeolocationPermissions.Callback callback) {
                if (isGranted(Manifest.permission.ACCESS_FINE_LOCATION)
                        || isGranted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
                    callback.invoke(origin, true, false);
                    return;
                }
                pendingGeoOrigin = origin;
                pendingGeoCallback = callback;
                locationLauncher.launch(new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                });
            }
        });
    }

    private void onCapturePermissionsResult(Map<String, Boolean> result) {
        PermissionRequest request = pendingCaptureRequest;
        pendingCaptureRequest = null;
        if (request == null) return;
        List<String> grantedResources = new ArrayList<>();
        for (String resource : pendingCaptureResources) {
            String permission = androidPermissionFor(resource);
            if (permission == null || Boolean.TRUE.equals(result.get(permission))) {
                grantedResources.add(resource);
            }
        }
        pendingCaptureResources = new String[0];
        if (grantedResources.isEmpty()) {
            request.deny();
            return;
        }
        Log.i(TAG, "Web capture granted after OS prompt: " + String.join(",", grantedResources));
        request.grant(grantedResources.toArray(new String[0]));
    }

    private void onLocationPermissionsResult(Map<String, Boolean> result) {
        GeolocationPermissions.Callback callback = pendingGeoCallback;
        pendingGeoCallback = null;
        if (callback == null) return;
        boolean granted = Boolean.TRUE.equals(result.get(Manifest.permission.ACCESS_FINE_LOCATION))
                || Boolean.TRUE.equals(result.get(Manifest.permission.ACCESS_COARSE_LOCATION));
        callback.invoke(pendingGeoOrigin, granted, false);
        pendingGeoOrigin = "";
    }

    private String androidPermissionFor(String webResource) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(webResource)) {
            return Manifest.permission.RECORD_AUDIO;
        }
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(webResource)) {
            return Manifest.permission.CAMERA;
        }
        return null;
    }

    private boolean isGranted(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }
}
