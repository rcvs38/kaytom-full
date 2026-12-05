package com.kaytom.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * KAYTOM OTA güncelleme eklentisi.
 *
 * GitHub Releases'den gelen APK'yı WebView üzerinden (büyük base64 köprüsü
 * istemeden) doğrudan native tarafta indirir; indirme ilerlemesini
 * `kaytomUpdateProgress` pencere olayıyla JS'e bildirir. İndirme tamamlandığında
 * APK, manifest'teki FileProvider (${applicationId}.fileprovider, cache-path)
 * üzerinden content:// URI olarak sistem paket yükleyicisine verilir; kullanıcı
 * tek dokunuşla kurulumu başlatır.
 *
 * Android 8+ "bilinmeyen kaynaklardan kurulum" izni (REQUEST_INSTALL_PACKAGES)
 * yoksa kurulum başlatılamaz; `canInstall` + `openInstallSettings` ile bu izin
 * sistemi ekranı açılıp tamamlanınca indirme tekrar denenir.
 */
@CapacitorPlugin(name = "KaytomUpdater")
public class KaytomUpdaterPlugin extends Plugin {

    private static final String PROGRESS_EVENT = "kaytomUpdateProgress";
    private static final String STATE_EVENT = "kaytomUpdateState";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private boolean canRequestPackageInstalls() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        try {
            return getContext().getPackageManager().canRequestPackageInstalls();
        } catch (Exception ex) {
            return false;
        }
    }

    /** Bilinmeyen kaynaklardan kurulum izni var mı? (REQUEST_INSTALL_PACKAGES) */
    @PluginMethod
    public void canInstall(PluginCall call) {
        try {
            call.resolve(new JSObject().put("allowed", canRequestPackageInstalls()));
        } catch (Exception ex) {
            call.reject("install_check_failed", ex.getMessage());
        }
    }

    /** Bilinmeyen kaynaklardan kurulum ayar ekranını açar (Android 8+). */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                call.resolve(new JSObject().put("opened", false));
                return;
            }
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception ex) {
            call.reject("install_settings_failed", ex.getMessage());
        }
    }

    private void emit(String event, JSObject payload) {
        try {
            getBridge().triggerWindowJSEvent(event, payload.toString());
        } catch (Exception ignore) {
            // olay tahtası yoksa sessiz geç
        }
    }

    /** İndirme ilerlemesi ve durum olaylarını JS tarafına gönderir. */
    private void emitProgress(long received, long total) {
        JSObject payload = new JSObject();
        payload.put("received", received);
        payload.put("total", total);
        emit(PROGRESS_EVENT, payload);
    }

    private void emitState(String state, String message) {
        JSObject payload = new JSObject();
        payload.put("state", state);
        payload.put("message", message == null ? "" : message);
        emit(STATE_EVENT, payload);
    }

    /**
     * APK'yı indirir ve sistem paket yükleyicisini (ACTION_VIEW) açar.
     * Promise indirici başlatıldıktan sonra çözülür; kurulum arayüzü Android'in
     * kendisidir. Yürütme arka planda (Worker) gerçekleşir.
     */
    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url", "");
        final String version = call.getString("version", "");
        if (url.isEmpty()) {
            call.reject("missing_url");
            return;
        }
        // Android 8+: sistem paket yükleyicisini açabilmek için "bilinmeyen
        // kaynaklardan kurulum" izni şart. Eksikse indirmeyi başlatmadan
        // JS'e bildir; JS ayar ekranını açıp kullanıcı izni verince tekrar dener.
        if (!canRequestPackageInstalls()) {
            JSObject result = new JSObject();
            result.put("ok", false);
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }
        final String fileName = "kaytom-guncel-v" + version.replaceAll("[^\\w.]", "") + ".apk";
        EXECUTOR.execute(() -> {
            FileOutputStream out = null;
            InputStream in = null;
            HttpURLConnection conn = null;
            try {
                emitState("downloading", fileName);
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("cache_dir_failed");
                    return;
                }
                File target = new File(dir, fileName);
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(20_000);
                conn.setReadTimeout(30_000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("Accept", "application/vnd.android.package-archive, */*");
                int code = conn.getResponseCode();
                if (code != 200 && code != 206) {
                    call.reject("download_status_" + code);
                    return;
                }
                long total = conn.getContentLengthLong();
                in = conn.getInputStream();
                out = new FileOutputStream(target);
                byte[] buffer = new byte[64 * 1024];
                int read;
                long received = 0;
                long lastSent = 0;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    received += read;
                    if (received - lastSent >= 256 * 1024 || received == total) {
                        lastSent = received;
                        emitProgress(received, total);
                    }
                }
                out.flush();
                out.close();
                out = null;
                in.close();
                in = null;
                conn.disconnect();
                conn = null;

                emitProgress(total, total);
                emitState("ready", target.getAbsolutePath());

                // FileProvider content:// URI üzerinden sistem paket yükleyicisine ver.
                String authority = getContext().getPackageName() + ".fileprovider";
                Uri contentUri = FileProvider.getUriForFile(getContext(), authority, target);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);

                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("path", target.getAbsolutePath());
                result.put("uri", contentUri.toString());
                call.resolve(result);
            } catch (Exception error) {
                emitState("failed", error.getMessage());
                call.reject("download_failed", error);
            } finally {
                try {
                    if (out != null) out.close();
                    if (in != null) in.close();
                    if (conn != null) conn.disconnect();
                } catch (Exception ignore) {
                    // zaten kapalı
                }
            }
        });
    }

    /** Yarıda kalan / eski indirmeleri önbellekten temizler (istemci başka dosya adı kullanır). */
    @PluginMethod
    public void clearCache(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), "updates");
            File[] files = dir.exists() ? dir.listFiles() : new File[0];
            if (files != null) {
                for (File file : files) {
                    if (file.isFile()) file.delete();
                }
            }
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("cleared", files == null ? 0 : files.length);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("clear_cache_failed", error);
        }
    }
}