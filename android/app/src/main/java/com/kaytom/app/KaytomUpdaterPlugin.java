package com.kaytom.app;

import android.content.Intent;
import android.net.Uri;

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
 */
@CapacitorPlugin(name = "KaytomUpdater")
public class KaytomUpdaterPlugin extends Plugin {

    private static final String PROGRESS_EVENT = "kaytomUpdateProgress";
    private static final String STATE_EVENT = "kaytomUpdateState";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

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