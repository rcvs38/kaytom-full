package com.kaytom.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.annotation.Nullable;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Base64;

/**
 * KAYTOM medya diski eklentisi.
 *
 * Android'in kapsamli depolama (scoped storage) kurallarina uygun olarak gelen
 * medyayi genel depolamada herkesin gorebildigi su klasor yapisina kaydeder:
 *
 *   Download/KAYTOM/KAYTOM Resimler
 *   Download/KAYTOM/KAYTOM Videolar
 *   Download/KAYTOM/KAYTOM PDF ve Belgeler
 *   Download/KAYTOM/KAYTOM Ekran Goruntuleri
 *
 * - API 29+ : MediaStore.Downloads koleksiyonuyla (izin gerekmez, dosya yoneticisinde gorunur).
 * - API <=28: Genel Downloads dizinine dogrudan yazar (WRITE_EXTERNAL_STORAGE).
 *
 * Buyuk dosyalar JS-WebView bugu yuzunden tek base64 metin olarak gelmez:
 * istemci parcalari sirayla `streamChunk` ile kucuk kumeler halinde gonderir,
 * native taraf gecici katalogya ekler ve `commitStream` ile tek hamlede
 * MediaStore'a tasir. Boylece dosya hicbir zaman ayni anda RAM'de tutulmaz.
 */
@CapacitorPlugin(name = "KaytomMedia")
public class KaytomMediaPlugin extends Plugin {

    public static final String BASE_SUB_DIR = "KAYTOM";

    private static String folderName(String folder) {
        if (folder == null) return "KAYTOM Dosyalar";
        switch (folder) {
            case "images": return "KAYTOM Resimler";
            case "videos": return "KAYTOM Videolar";
            case "documents": return "KAYTOM PDF ve Belgeler";
            case "screenshots": return "KAYTOM Ekran Goruntuleri";
            default: return "KAYTOM Dosyalar";
        }
    }

    private String cachePath(String transferId) {
        File dir = new File(getContext().getCacheDir(), "kaytom-transfers");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, transferId).getAbsolutePath();
    }

    @PluginMethod
    public void ensureFolders(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // MediaStore RELATIVE_PATH klasorleri ilk yazimda olusturulur; burada
                // varligini dogrulamak icin hicbir sey yapmamiz gerekmez.
                call.resolve(new JSObject().put("ok", true));
                return;
            }
            String base = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).getAbsolutePath();
            String[] folders = {"KAYTOM Resimler", "KAYTOM Videolar", "KAYTOM PDF ve Belgeler", "KAYTOM Ekran Goruntuleri"};
            for (String folder : folders) {
                File dir = new File(base, "KAYTOM" + File.separator + folder);
                if (!dir.exists()) dir.mkdirs();
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("ensure_folders_failed", error);
        }
    }

    /** Kucuk dosyalar icin tek hamlede MediaStore'a yazar. */
    @PluginMethod
    public void saveMedia(PluginCall call) {
        try {
            String name = safeName(call.getString("name", "kaytom-file"));
            String mime = call.getString("mime", "application/octet-stream");
            String folder = call.getString("folder", "documents");
            String base64 = call.getString("base64", "");
            byte[] bytes = decode(base64);
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath(folder));
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            ContentResolver resolver = getContext().getContentResolver();
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                call.reject("insert_failed");
                return;
            }
            OutputStream out = resolver.openOutputStream(uri);
            if (out == null) {
                call.reject("open_failed");
                return;
            }
            out.write(bytes);
            out.flush();
            out.close();
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
            JSObject result = new JSObject();
            result.put("uri", uri.toString());
            result.put("displayPath", "Download/" + BASE_SUB_DIR + "/" + folderName(folder) + "/" + name);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("save_media_failed", error);
        }
    }

    /** Buyuk dosya akisi: parcalari gecici katalogya yazar. */
    @PluginMethod
    public void streamChunk(PluginCall call) {
        try {
            String transferId = call.getString("transferId", "");
            if (transferId.isEmpty()) {
                call.reject("missing_transfer_id");
                return;
            }
            String base64 = call.getString("base64", "");
            byte[] chunk = decode(base64);
            boolean append = call.getBoolean("append", false);
            File target = new File(cachePath(transferId));
            OutputStream out = new FileOutputStream(target, append);
            out.write(chunk);
            out.flush();
            out.close();
            call.resolve();
        } catch (Exception error) {
            call.reject("stream_chunk_failed", error);
        }
    }

    /** Akis tamamlaninca gecici katalogyayi MediaStore'daki KAYTOM klasorune tasir. */
    @PluginMethod
    public void commitStream(PluginCall call) {
        try {
            String transferId = call.getString("transferId", "");
            String name = safeName(call.getString("name", "kaytom-file"));
            String mime = call.getString("mime", "application/octet-stream");
            String folder = call.getString("folder", "documents");
            File source = new File(cachePath(transferId));
            if (!source.exists()) {
                call.reject("transfer_missing");
                return;
            }
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath(folder));
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            ContentResolver resolver = getContext().getContentResolver();
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                call.reject("insert_failed");
                return;
            }
            OutputStream out = resolver.openOutputStream(uri);
            if (out == null) {
                call.reject("open_failed");
                return;
            }
            java.io.FileInputStream in = new java.io.FileInputStream(source);
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
            }
            in.close();
            out.flush();
            out.close();
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
            source.delete();
            JSObject result = new JSObject();
            result.put("uri", uri.toString());
            result.put("displayPath", "Download/" + BASE_SUB_DIR + "/" + folderName(folder) + "/" + name);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("commit_stream_failed", error);
        }
    }

    /** Yaris kalan / iptal edilen transferin gecici dosyasini temizler. */
    @PluginMethod
    public void cancelStream(PluginCall call) {
        try {
            String transferId = call.getString("transferId", "");
            File target = new File(cachePath(transferId));
            if (target.exists()) target.delete();
            call.resolve();
        } catch (Exception error) {
            call.reject("cancel_stream_failed", error);
        }
    }

    /** Dosyayi Android cihazinda uygun uygulamayla acar (PDF, resim, video...). */
    @PluginMethod
    public void openUri(PluginCall call) {
        try {
            String uriString = call.getString("uri", "");
            String mime = call.getString("mime", "application/octet-stream");
            if (uriString.isEmpty()) {
                call.reject("missing_uri");
                return;
            }
            Uri uri = Uri.parse(uriString);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mime);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("open_failed", error);
        }
    }

    private String relativePath(String folder) {
        return Environment.DIRECTORY_DOWNLOADS + File.separator + BASE_SUB_DIR + File.separator + folderName(folder);
    }

    private byte[] decode(String base64) {
        byte[] bytes = Base64.getDecoder().decode(base64);
        return bytes;
    }

    private String safeName(@Nullable String value) {
        String name = value == null ? "" : value.replaceAll("[^\\w.\\-]", "_");
        if (name.trim().isEmpty()) name = "kaytom-file";
        if (name.length() > 120) name = name.substring(name.length() - 120);
        return name;
    }
}
