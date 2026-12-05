package com.kaytom.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Android calisma izinlerini uygulama acilisinda tek seferde ister, WebView
 * medya yakalamasini gercek OS izinleriyle eslestirir ve WebRTC ses cikisini
 * (hoparlor/kulaklik) yonetir. Ayrica arama sinyalini uyutmayan oncelikli
 * servisi ve gelen arama bildirimini yonetir.
 */
@CapacitorPlugin(
        name = "KaytomPermissions",
        permissions = {
                @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO}),
                @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}),
                @Permission(alias = "location", strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }),
                @Permission(alias = "contacts", strings = {Manifest.permission.READ_CONTACTS})
        }
)
public class KaytomPermissionsPlugin extends Plugin {
    private boolean speakerOn = false;
    private boolean audioFocusHeld = false;

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        // Arama boyunca odak gasp edilmez; yalnizca diger uygulamalara
        // karsi sesin kisilmamasini saglar.
    };

    @PluginMethod
    public void request(PluginCall call) {
        List<String> aliases = requestedAliases(call);
        if (aliases.isEmpty()) {
            call.resolve(grantedResult(true));
            return;
        }
        if (allGranted(aliases)) {
            call.resolve(permissionResult(aliases));
            return;
        }
        // Capacitor 6 AndroidX Activity Result API ile sonucu permissionResult
        // metoduna yonlendirir; requestCode tabanli eski yontem calismaz.
        requestPermissionForAliases(aliases.toArray(new String[0]), call, "permissionResult");
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        call.resolve(permissionResult(requestedAliases(call)));
    }

    @PluginMethod
    public void check(PluginCall call) {
        call.resolve(permissionResult(requestedAliases(call)));
    }

    @PluginMethod
    public void speaker(PluginCall call) {
        try {
            speakerOn = call.getBoolean("enabled", true);
            AudioManager manager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (manager != null) {
                // Modu MODE_NORMAL'a dondurmek WebRTC sesini kulakliga yonlendirmez.
                // Arama boyunca MODE_IN_COMMUNICATION korunur; sadece hoparlor ac/kapat.
                manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                manager.setSpeakerphoneOn(speakerOn);
                int max = manager.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL);
                manager.setStreamVolume(AudioManager.STREAM_VOICE_CALL, Math.max(1, max), 0);
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject("speaker_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void callAudio(PluginCall call) {
        try {
            boolean enabled = call.getBoolean("enabled", true);
            AudioManager manager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (manager != null) {
                if (enabled) {
                    manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                    manager.setSpeakerphoneOn(speakerOn);
                    if (!audioFocusHeld) {
                        int result = manager.requestAudioFocus(
                                focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN);
                        audioFocusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                    }
                    startBluetoothSco(manager);
                } else {
                    stopBluetoothSco(manager);
                    if (audioFocusHeld) {
                        manager.abandonAudioFocus(focusListener);
                        audioFocusHeld = false;
                    }
                    manager.setSpeakerphoneOn(false);
                    manager.setMode(AudioManager.MODE_NORMAL);
                }
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject("audio_failed", ex.getMessage());
        }
    }

    private void startBluetoothSco(AudioManager manager) {
        try {
            manager.startBluetoothSco();
            manager.setBluetoothScoOn(true);
        } catch (SecurityException ignored) {
            // BLUETOOTH_CONNECT izni verilmediyse varsayilan cihaz kullanilir.
        }
    }

    private void stopBluetoothSco(AudioManager manager) {
        try {
            manager.setBluetoothScoOn(false);
            manager.stopBluetoothSco();
        } catch (SecurityException ignored) {
            // Zaten kapali.
        }
    }

    @PluginMethod
    public void startCallService(PluginCall call) {
        try {
            KaytomCallService.ensureChannel(getContext());
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), KaytomCallService.class));
            call.resolve();
        } catch (Exception ex) {
            call.reject("call_service_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void stopCallService(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), KaytomCallService.class));
            KaytomCallService.hideIncoming(getContext());
            call.resolve();
        } catch (Exception ex) {
            call.reject("call_service_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void batteryOptimization(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManagerCompat.request(getContext());
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject("battery_optimization_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void showIncomingCall(PluginCall call) {
        try {
            String callId = call.getString("callId", "");
            String caller = call.getString("caller", "KAYTOM");
            boolean video = call.getBoolean("video", false);
            KaytomCallService.showIncoming(getContext(), callId, caller, video);
            call.resolve();
        } catch (Exception ex) {
            call.reject("notification_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void hideIncomingCall(PluginCall call) {
        try {
            KaytomCallService.hideIncoming(getContext());
            call.resolve();
        } catch (Exception ex) {
            call.reject("notification_failed", ex.getMessage());
        }
    }

    /**
     * Android 14+ tam ekran arama bildirimi (FULL_SCREEN_INTENT) izni.
     * 'size 0' olmayan kilit ekranı üzerinde tam ekran aktivite açılabilmesi
     * için kullanıcıdan ayrı bir "Tam Ekran İçerik Anları" (başka uygulamalara
     * göster) izni gerekir. canUseFullScreenIntent() false ise ayar ekranı açılır.
     */
    @PluginMethod
    public void fullScreenIntentAccess(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                call.resolve(new JSObject().put("required", false));
                return;
            }
            NotificationManager manager =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            boolean allowed = manager != null && manager.canUseFullScreenIntent();
            if (allowed) {
                call.resolve(new JSObject().put("required", false));
                return;
            }
            Activity activity = getActivity();
            if (activity != null) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                settings.setData(Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(call, settings, "fullScreenIntentResult");
            } else {
                call.resolve(new JSObject().put("required", true).put("canOpenSettings", false));
            }
        } catch (Exception ex) {
            call.reject("full_screen_access_failed", ex.getMessage());
        }
    }

    @ActivityCallback
    private void fullScreenIntentResult(PluginCall call, ActivityResult result) {
        NotificationManager manager =
                (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        boolean allowed = manager != null && manager.canUseFullScreenIntent();
        call.resolve(new JSObject()
                .put("required", true)
                .put("allowed", allowed));
    }

    /** Android 13+ bildirim (POST_NOTIFICATIONS) izin durumunu döndürür. */
    @PluginMethod
    public void fullScreenIntentStatus(PluginCall call) {
        try {
            JSObject result = new JSObject();
            NotificationManager manager =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            boolean allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    || (manager != null && manager.canUseFullScreenIntent());
            result.put("allowed", allowed);
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("full_screen_status_failed", ex.getMessage());
        }
    }

    /**
     * Üreticiye özel arka plan / derin uyku koruma ekranını açar ("Arka Plan
     * Korumasını Aç"). Samsung, Xiaomi/Redmi/POCO, Huawei/Honor, OPPO/realme ve
     * vivo için bilinen AutoStart/derin uyku ekranı try-catch ile denenir; cihazda
     * yoksa uygulama detay ayarlarına düşülür.
     */
    @PluginMethod
    public void openAutoStartSettings(PluginCall call) {
        try {
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("no_activity");
                return;
            }
            KaytomPermissionWizard.openAutoStartSettings(activity);
            call.resolve();
        } catch (Exception ex) {
            call.reject("autostart_failed", ex.getMessage());
        }
    }

    /**
     * Kilit ekranında arama gelmesini engelleyen kritik izinlerin anlık durumunu
     * döndürür (web tarafı ayar ekranında gösterebilir).
     */
    @PluginMethod
    public void criticalPermissionStatus(PluginCall call) {
        try {
            Context context = getContext();
            JSObject result = new JSObject();
            result.put("notification", !KaytomPermissionWizard.needsNotification(context));
            result.put("battery", !KaytomPermissionWizard.needsBattery(context));
            result.put("fullScreenIntent", !KaytomPermissionWizard.needsFullScreen(context));
            result.put("overlay", !KaytomPermissionWizard.needsOverlay(context));
            result.put("manufacturer", KaytomPermissionWizard.manufacturerName());
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("critical_status_failed", ex.getMessage());
        }
    }

    private static final class PowerManagerCompat {
        static void request(Context context) {
            android.os.PowerManager manager =
                    (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (manager == null || manager.isIgnoringBatteryOptimizations(context.getPackageName())) return;
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        }
    }

    private List<String> requestedAliases(PluginCall call) {
        JSArray requested = call.getArray("permissions", new JSArray());
        List<String> aliases = new ArrayList<>();
        for (int index = 0; index < requested.length(); index += 1) {
            String key = requested.optString(index, "");
            if (isKnownAlias(key) && !aliases.contains(key)) aliases.add(key);
        }
        return aliases;
    }

    private boolean isKnownAlias(String alias) {
        return "microphone".equals(alias)
                || "camera".equals(alias)
                || "location".equals(alias)
                || "contacts".equals(alias);
    }

    private boolean allGranted(List<String> aliases) {
        for (String alias : aliases) {
            if (!isGranted(alias)) return false;
        }
        return true;
    }

    private boolean isGranted(String alias) {
        switch (alias) {
            case "microphone":
                return isGrantedPermission(Manifest.permission.RECORD_AUDIO);
            case "camera":
                return isGrantedPermission(Manifest.permission.CAMERA);
            case "location":
                return isGrantedPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                        || isGrantedPermission(Manifest.permission.ACCESS_COARSE_LOCATION);
            case "contacts":
                return isGrantedPermission(Manifest.permission.READ_CONTACTS);
            default:
                return true;
        }
    }

    private boolean isGrantedPermission(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject permissionResult(List<String> aliases) {
        JSObject result = new JSObject();
        JSObject details = new JSObject();
        boolean all = true;
        for (String alias : aliases) {
            boolean granted = isGranted(alias);
            details.put(alias, granted);
            all = all && granted;
        }
        result.put("granted", all);
        result.put("permissions", details);
        return result;
    }

    private JSObject grantedResult(boolean granted) {
        JSObject result = new JSObject();
        result.put("granted", granted);
        return result;
    }
}
