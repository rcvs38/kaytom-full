package com.kaytom.app;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.List;

/**
 * KAYTOM Ses & Zil Tonu Yöneticisi eklentisi.
 *
 * Kullanıcının cihazından seçtiği MP3/WAV/OGG/M4A dosyasını uygulamanın dahili
 * deposuna (filesDir/custom_sounds/) kalıcı olarak kopyalar ve FileProvider
 * üzerinden güvenli content:// URI olarak döndürür. Böylece orijinal dosya
 * silinse / izin süresi dolsa bile zil sesi bozulmaz.
 *
 * Android 8.0+ (API 26+) bildirim kanallarının sesi oluşturulduktan sonra
 * değiştirilemez; bu yüzden her özel ses için sürümlü/dinamik bir kanal
 * (kaytom_call_channel_<hash>) oluşturulur ve eski kanallar temizlenir.
 * KaytomCallService / KaytomFirebaseMessagingService yayın anında saklanan
 * kanal kimliğini okur, böylece kilitli ekranda bile seçilen ses çalar.
 */
@CapacitorPlugin(name = "KaytomSounds")
public class KaytomSoundsPlugin extends Plugin {

    public static final String PREF = "kaytom_sounds";
    public static final String KEY_CALL_CHANNEL = "call_channel_id";
    public static final String KEY_CALL_URI = "call_sound_uri";
    public static final String KEY_MSG_CHANNEL = "message_channel_id";
    public static final String KEY_MSG_URI = "message_sound_uri";

    // KaytomCallService.CHANNEL_ID ile aynı sürümlü taban: eski sessiz kanal
    // (kaytom_call_channel) kullanılmaz; özel ses kanalları bunun altında üretilir.
    // Farklı olursa deleteDynamicChannels varsayılan kanalı yanlışlıkla silebilir.
    public static final String CALL_CHANNEL_BASE = "kaytom_call_channel_v2";
    public static final String MSG_CHANNEL_BASE = "kaytom_message_channel";

    private static final String SUB_DIR = "custom_sounds";
    private static final String[] AUDIO_MIME_TYPES = {
            "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/ogg",
            "application/ogg", "audio/mp4", "audio/x-m4a", "audio/aac",
            "audio/flac", "audio/amr", "audio/3gpp", "audio/x-ms-wma"
    };

    private MediaPlayer previewPlayer;
    private boolean previewLooping = false;

    /* ------------------------------------------------------------------ */
    /* Ortak yardımcılar                                                     */
    /* ------------------------------------------------------------------ */

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    static String storedCallChannel(Context context) {
        try {
            String id = prefs(context).getString(KEY_CALL_CHANNEL, "");
            if (id == null || id.isEmpty()) return null;
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(id) != null) return id;
        } catch (Exception ignored) {
            // bozuk kayıt → varsayılan kanal
        }
        return null;
    }

    static String storedMessageChannel(Context context) {
        try {
            String id = prefs(context).getString(KEY_MSG_CHANNEL, "");
            if (id == null || id.isEmpty()) return null;
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(id) != null) return id;
        } catch (Exception ignored) {
            // bozuk kayıt → varsayılan kanal
        }
        return null;
    }

    private File soundsDir() {
        File dir = new File(getContext().getFilesDir(), SUB_DIR);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private String sanitizeName(String value) {
        String name = value == null ? "" : value.trim();
        name = name.replaceAll("[^\\w.\\-\\u00C0-\\u024F ]", "_").replaceAll("\\s+", "_");
        if (name.isEmpty()) name = "kaytom-sound";
        if (name.length() > 80) name = name.substring(name.length() - 80);
        if (!name.toLowerCase().matches(".*\\.(mp3|wav|ogg|m4a|aac|flac|amr|3gp|wma)$")) name += ".mp3";
        return name;
    }

    private static String shortHash(String value) {
        int hash = (value == null ? "".hashCode() : value.hashCode()) ^ (value == null ? 0 : value.length() * 31);
        return Integer.toHexString(hash);
    }

    /** Kullanıcı dosyasını dahili depoya kopyalar ve FileProvider URI'si döndürür. */
    private Uri importToInternalStorage(Uri source, String name) throws Exception {
        File dir = soundsDir();
        String safe = sanitizeName(name);
        File target = new File(dir, safe);
        ContentResolver resolver = getContext().getContentResolver();
        InputStream in = resolver.openInputStream(source);
        if (in == null) throw new Exception("source_not_readable");
        try (FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        } finally {
            try { in.close(); } catch (Exception ignored) { }
        }
        // Sistem bildirim oynatıcısının okuyabilmesi için dosyayı herkese okunur yap.
        try {
            target.setReadable(true, false);
        } catch (Exception ignored) { }
        String authority = getContext().getPackageName() + ".fileprovider";
        Uri contentUri = FileProvider.getUriForFile(getContext(), authority, target);
        // Aynı uygulamanın WebView'i / sistem ses oynatıcısı okuyabilsin diye izin ver.
        try {
            getContext().grantUriPermission(getContext().getPackageName(), contentUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) { }
        return contentUri;
    }

    /* ------------------------------------------------------------------ */
    /* Dosya seçici                                                          */
    /* ------------------------------------------------------------------ */

    /** ACTION_OPEN_DOCUMENT ile cihazdaki MP3/WAV/OGG/M4A dosyalarını seçtirir. */
    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, AUDIO_MIME_TYPES);
        try {
            startActivityForResult(call, intent, "pickFileResult");
        } catch (Exception error) {
            call.reject("picker_failed", error);
        }
    }

    @ActivityCallback
    private void pickFileResult(PluginCall call, ActivityResult result) {
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        try {
            // Kalıcı okuma izni al (orijinal dosya saklansa da okunabilsin).
            getContext().getContentResolver().takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
            // takılamıyorsa kopyalama yine de ilk erişimde yapılır
        }
        String displayName = queryDisplayName(uri);
        String mime = getContext().getContentResolver().getType(uri);
        if (mime == null || mime.isEmpty()) mime = "audio/*";
        long size = querySize(uri);
        JSObject out = new JSObject();
        out.put("uri", uri.toString());
        out.put("name", displayName);
        out.put("mime", mime);
        out.put("size", size);
        out.put("cancelled", false);
        call.resolve(out);
    }

    private String queryDisplayName(Uri uri) {
        try {
            ContentResolver resolver = getContext().getContentResolver();
            try (android.database.Cursor cursor = resolver.query(uri, null, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (index >= 0 && !cursor.isNull(index)) return cursor.getString(index);
                }
            }
        } catch (Exception ignored) { }
        String last = uri.getLastPathSegment();
        return last == null || last.isEmpty() ? "kaytom-sound" : last;
    }

    private long querySize(Uri uri) {
        try {
            ContentResolver resolver = getContext().getContentResolver();
            try (android.database.Cursor cursor = resolver.query(uri, null, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int index = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (index >= 0 && !cursor.isNull(index)) return cursor.getLong(index);
                }
            }
        } catch (Exception ignored) { }
        return 0;
    }

    /* ------------------------------------------------------------------ */
    /* İçe aktarma / önizleme                                                */
    /* ------------------------------------------------------------------ */

    /** Seçilen dosyayı dahili depoya kopyalar ve güvenli content:// URI döndürür. */
    @PluginMethod
    public void importSound(PluginCall call) {
        String uriString = call.getString("uri", "");
        String name = call.getString("name", "kaytom-sound.mp3");
        if (uriString.isEmpty()) {
            call.reject("missing_uri");
            return;
        }
        try {
            Uri contentUri = importToInternalStorage(Uri.parse(uriString), name);
            JSObject result = new JSObject();
            result.put("uri", contentUri.toString());
            result.put("name", sanitizeName(name));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("import_failed", error);
        }
    }

    /** Seçilen sesi anında önizler. `loop: true` ise durdurulana dek döngü çalar. */
    @PluginMethod
    public void previewSound(PluginCall call) {
        String uriString = call.getString("uri", "");
        boolean loop = call.getBoolean("loop", false);
        if (uriString.isEmpty()) {
            call.reject("missing_uri");
            return;
        }
        stopPreviewInternal();
        try {
            MediaPlayer player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
            player.setDataSource(getContext(), Uri.parse(uriString));
            player.setLooping(loop);
            player.setOnCompletionListener(mp -> {
                if (!previewLooping) previewPlayer = null;
            });
            player.setOnErrorListener((mp, what, extra) -> {
                previewPlayer = null;
                return true;
            });
            player.prepare();
            player.start();
            previewPlayer = player;
            previewLooping = loop;
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("preview_failed", error);
        }
    }

    /** Önizlemeyi durdurur. */
    @PluginMethod
    public void stopPreview(PluginCall call) {
        stopPreviewInternal();
        call.resolve(new JSObject().put("ok", true));
    }

    private void stopPreviewInternal() {
        previewLooping = false;
        if (previewPlayer != null) {
            try {
                previewPlayer.stop();
            } catch (Exception ignored) { }
            try {
                previewPlayer.release();
            } catch (Exception ignored) { }
            previewPlayer = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopPreviewInternal();
        super.handleOnDestroy();
    }

    /* ------------------------------------------------------------------ */
    /* Dinamik bildirim kanalları                                            */
    /* ------------------------------------------------------------------ */

    /** Gelen arama için kullanıcı sesini kanala bağlar (sürümlü kanal). */
    @PluginMethod
    public void applyCallSound(PluginCall call) {
        applyChannelSound(call, CALL_CHANNEL_BASE, "KAYTOM Aramaları",
                call.getString("uri", ""), call.getString("tone", ""), "call",
                AudioAttributes.USAGE_NOTIFICATION_RINGTONE,
                KEY_CALL_CHANNEL, KEY_CALL_URI);
    }

    /** Mesaj/bildirim için kullanıcı sesini kanala bağlar (sürümlü kanal). */
    @PluginMethod
    public void applyMessageSound(PluginCall call) {
        applyChannelSound(call, MSG_CHANNEL_BASE, "KAYTOM Mesajlar",
                call.getString("uri", ""), call.getString("tone", ""), "message",
                AudioAttributes.USAGE_NOTIFICATION,
                KEY_MSG_CHANNEL, KEY_MSG_URI);
    }

    /** Varsayılana sıfırlar: dinamik kanalları siler, temel kanalı kullanır. */
    @PluginMethod
    public void resetCallSound(PluginCall call) {
        resetChannelSound(call, CALL_CHANNEL_BASE, KEY_CALL_CHANNEL, KEY_CALL_URI);
    }

    /** Varsayılana sıfırlar: dinamik kanalları siler, temel kanalı kullanır. */
    @PluginMethod
    public void resetMessageSound(PluginCall call) {
        resetChannelSound(call, MSG_CHANNEL_BASE, KEY_MSG_CHANNEL, KEY_MSG_URI);
    }

    /** Mevcut ses/kanal durumunu döndürür (UI açılışında senkronizasyon için). */
    @PluginMethod
    public void getSoundState(PluginCall call) {
        JSObject result = new JSObject();
        SharedPreferences prefs = prefs();
        result.put("callChannelId", prefs.getString(KEY_CALL_CHANNEL, ""));
        result.put("callSoundUri", prefs.getString(KEY_CALL_URI, ""));
        result.put("messageChannelId", prefs.getString(KEY_MSG_CHANNEL, ""));
        result.put("messageSoundUri", prefs.getString(KEY_MSG_URI, ""));
        call.resolve(result);
    }

    private void applyChannelSound(PluginCall call, String baseId, String label,
                                   String customUri, String tone, String toneCategory,
                                   int usage, String keyChannel, String keyUri) {
        try {
            String soundUri = "";
            if (customUri != null && !customUri.isEmpty()) {
                soundUri = customUri;
            } else if (tone != null && !tone.isEmpty()) {
                File wav = KaytomToneGenerator.ensureToneWav(getContext(), toneCategory, tone);
                if (wav != null && wav.exists()) {
                    String authority = getContext().getPackageName() + ".fileprovider";
                    Uri contentUri = FileProvider.getUriForFile(getContext(), authority, wav);
                    try {
                        getContext().grantUriPermission(getContext().getPackageName(), contentUri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Exception ignored) { }
                    soundUri = contentUri.toString();
                }
            }

            SharedPreferences prefs = prefs();
            NotificationManager manager =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) {
                call.reject("no_notification_manager");
                return;
            }

            if (soundUri.isEmpty()) {
                // Varsayılana dön: tüm dinamik kanalları sil, temel kanalı yaz.
                deleteDynamicChannels(manager, baseId, null);
                prefs.edit().remove(keyChannel).remove(keyUri).apply();
                call.resolve(new JSObject().put("ok", true).put("channelId", baseId).put("reset", true));
                return;
            }

            String hash = shortHash(baseId + "|" + soundUri);
            String channelId = baseId + "_" + hash;
            NotificationChannel existing = manager.getNotificationChannel(channelId);
            if (existing == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(channelId, label,
                        NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("KAYTOM özel ses: " + label);
                channel.enableVibration(true);
                channel.enableLights(true);
                channel.setLightColor(0xFF00B4D8);
                channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                channel.setBypassDnd(true);
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .setUsage(usage)
                        .build();
                channel.setSound(Uri.parse(soundUri), attrs);
                manager.createNotificationChannel(channel);
            }
            // Eski sürümlü kanalları temizle.
            deleteDynamicChannels(manager, baseId, channelId);
            prefs.edit().putString(keyChannel, channelId).putString(keyUri, soundUri).apply();
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("channelId", channelId);
            result.put("uri", soundUri);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("apply_sound_failed", error);
        }
    }

    private void resetChannelSound(PluginCall call, String baseId, String keyChannel, String keyUri) {
        try {
            NotificationManager manager =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) deleteDynamicChannels(manager, baseId, null);
            prefs().edit().remove(keyChannel).remove(keyUri).apply();
            call.resolve(new JSObject().put("ok", true).put("channelId", baseId).put("reset", true));
        } catch (Exception error) {
            call.reject("reset_failed", error);
        }
    }

    /** `baseId_*` ile başlayan, `keepId` dışındaki tüm dinamik kanalları siler. */
    static void deleteDynamicChannels(NotificationManager manager, String baseId, String keepId) {
        if (manager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            List<NotificationChannel> channels = manager.getNotificationChannels();
            if (channels == null) return;
            for (NotificationChannel channel : channels) {
                String id = channel.getId();
                if (id != null && id.startsWith(baseId + "_") && !id.equals(keepId)) {
                    manager.deleteNotificationChannel(id);
                }
            }
        } catch (Exception ignored) {
            // temizlik isteğe bağlıdır
        }
    }
}
