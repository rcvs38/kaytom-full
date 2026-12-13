package com.kaytom.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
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
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Base64;

/**
 * KAYTOM medya diski eklentisi.
 *
 * Gelen medya, dosya yoneticisinden kalici olarak gorulebilen su yapiya yazilir:
 *
 *   Download/KAYTOM/Resimler
 *   Download/KAYTOM/Videolar
 *   Download/KAYTOM/Belgeler
 *   Download/KAYTOM/Veri
 *
 * - API 29+ : MediaStore.Downloads koleksiyonu (izin gerekmez, dosya yoneticisinde
 *   gorunur). Bos klasorler `.kaytom-klasor` isaret dosyasiyla kalici tutulur.
 * - API <=28: Genel Downloads dizinine dogrudan yazilir (WRITE_EXTERNAL_STORAGE).
 *
 * Ayni ada sahip dosyalar "ad (1).uzanti" seklinde benzersizlestirilir; hicbir
 * gelen medya onceki dosyanin uzerine yazmaz.
 *
 * Buyuk dosyalar JS-WebView bugu yuzunden tek base64 metin olarak gelmez:
 * istemci parcalari sirayla `streamChunk` ile kucuk kumeler halinde gonderir,
 * native taraf gecici katalogya ekler ve `commitStream` ile tek hamlede
 * MediaStore'a tasir. Boylece dosya hicbir zaman ayni anda RAM'de tutulmaz.
 */
@CapacitorPlugin(name = "KaytomMedia")
public class KaytomMediaPlugin extends Plugin {

    public static final String BASE_SUB_DIR = "KAYTOM";
    /** Bos klasorlerin silinmemesi icin birakilan gizli isaret dosyasi. */
    private static final String FOLDER_MARKER = ".kaytom-klasor";
    private static final String[] FOLDERS = {"Resimler", "Videolar", "Belgeler", "Veri"};

    private static String folderName(String folder) {
        if (folder == null) return "Belgeler";
        switch (folder) {
            case "images": return "Resimler";
            case "screenshots": return "Resimler";
            case "videos": return "Videolar";
            case "documents": return "Belgeler";
            case "data": return "Veri";
            default: return "Belgeler";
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
                ContentResolver resolver = getContext().getContentResolver();
                for (String folder : FOLDERS) ensureMarker(resolver, folder);
                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("base", "Download/" + BASE_SUB_DIR);
                call.resolve(result);
                return;
            }
            File base = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), BASE_SUB_DIR);
            if (!base.exists()) base.mkdirs();
            for (String folder : FOLDERS) {
                File dir = new File(base, folder);
                if (!dir.exists()) dir.mkdirs();
                File marker = new File(dir, FOLDER_MARKER);
                if (!marker.exists()) {
                    try { marker.createNewFile(); } catch (Exception ignored) { /* isaret yazilamadi */ }
                }
            }
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("base", base.getAbsolutePath());
            call.resolve(result);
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
            String folder = folderName(call.getString("folder", "documents"));
            byte[] bytes = decode(call.getString("base64", ""));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                JSObject result = writeToStore(name, mime, folder, bytes, null);
                call.resolve(result);
                return;
            }
            File target = legacyTarget(folder, name);
            FileOutputStream out = new FileOutputStream(target);
            out.write(bytes);
            out.flush();
            out.close();
            call.resolve(legacyResult(target, folder));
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
            String folder = folderName(call.getString("folder", "documents"));
            File source = new File(cachePath(transferId));
            if (!source.exists()) {
                call.reject("transfer_missing");
                return;
            }
            JSObject result;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                result = writeToStore(name, mime, folder, null, source);
            } else {
                File target = legacyTarget(folder, name);
                FileInputStream in = new FileInputStream(source);
                FileOutputStream out = new FileOutputStream(target);
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                in.close();
                out.flush();
                out.close();
                result = legacyResult(target, folder);
            }
            source.delete();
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

    /** API 29+ tek yazim noktasi: benzersiz ad + MediaStore kaydi. */
    private JSObject writeToStore(String name, String mime, String folder, byte[] bytes, File source) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String relativePath = Environment.DIRECTORY_DOWNLOADS + File.separator + BASE_SUB_DIR + File.separator + folder;
        String unique = uniqueDisplayName(resolver, relativePath, name);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, unique);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IllegalStateException("insert_failed");
        OutputStream out = resolver.openOutputStream(uri);
        if (out == null) throw new IllegalStateException("open_failed");
        if (bytes != null) {
            out.write(bytes);
        } else if (source != null) {
            FileInputStream in = new FileInputStream(source);
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            in.close();
        }
        out.flush();
        out.close();
        values.clear();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, values, null, null);
        JSObject result = new JSObject();
        result.put("uri", uri.toString());
        result.put("displayPath", "Download/" + BASE_SUB_DIR + "/" + folder + "/" + unique);
        return result;
    }

    /** Bos klasorun kalici olmasi icin gizli bir isaret dosyasi birakir. */
    private void ensureMarker(ContentResolver resolver, String folder) {
        String relativePath = Environment.DIRECTORY_DOWNLOADS + File.separator + BASE_SUB_DIR + File.separator + folder;
        if (displayNameExists(resolver, relativePath, FOLDER_MARKER)) return;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, FOLDER_MARKER);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) return;
        values.clear();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, values, null, null);
    }

    private String uniqueDisplayName(ContentResolver resolver, String relativePath, String name) {
        String base = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0 && dot < name.length() - 1) {
            base = name.substring(0, dot);
            ext = name.substring(dot);
        }
        String candidate = name;
        int counter = 1;
        while (displayNameExists(resolver, relativePath, candidate) && counter < 10000) {
            candidate = base + " (" + counter + ")" + ext;
            counter += 1;
        }
        return candidate;
    }

    private boolean displayNameExists(ContentResolver resolver, String relativePath, String displayName) {
        String path = relativePath.endsWith(File.separator) ? relativePath : relativePath + File.separator;
        String selection = MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + "=?";
        try (Cursor cursor = resolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                new String[]{MediaStore.MediaColumns._ID},
                selection,
                new String[]{path, displayName},
                null)) {
            return cursor != null && cursor.getCount() > 0;
        } catch (Exception error) {
            return false;
        }
    }

    private File legacyTarget(String folder, String name) {
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), BASE_SUB_DIR + File.separator + folder);
        if (!dir.exists()) dir.mkdirs();
        File target = new File(dir, name);
        String base = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0 && dot < name.length() - 1) {
            base = name.substring(0, dot);
            ext = name.substring(dot);
        }
        int counter = 1;
        while (target.exists() && counter < 10000) {
            target = new File(dir, base + " (" + counter + ")" + ext);
            counter += 1;
        }
        return target;
    }

    private JSObject legacyResult(File target, String folder) {
        JSObject result = new JSObject();
        result.put("uri", Uri.fromFile(target).toString());
        result.put("displayPath", "Download/" + BASE_SUB_DIR + "/" + folder + "/" + target.getName());
        return result;
    }

    private byte[] decode(String base64) {
        String raw = base64 == null ? "" : base64;
        int comma = raw.indexOf(',');
        if (comma >= 0) raw = raw.substring(comma + 1);
        return Base64.getDecoder().decode(raw);
    }

    private String safeName(@Nullable String value) {
        String name = value == null ? "" : value.replaceAll("[^\\w.\\-]", "_");
        if (name.trim().isEmpty()) name = "kaytom-file";
        if (name.length() > 120) name = name.substring(name.length() - 120);
        return name;
    }
}
