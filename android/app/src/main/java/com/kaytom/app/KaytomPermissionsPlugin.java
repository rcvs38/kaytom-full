package com.kaytom.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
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
import java.util.HashSet;
import java.util.List;
import java.util.Set;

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
                @Permission(alias = "contacts", strings = {Manifest.permission.READ_CONTACTS}),
                @Permission(alias = "bluetooth", strings = {
                        Manifest.permission.BLUETOOTH_CONNECT,
                        Manifest.permission.BLUETOOTH_SCAN
                })
        }
)
public class KaytomPermissionsPlugin extends Plugin {
    private static final String AUDIO_DEVICE_EVENT = "audioDeviceChanged";
    private boolean speakerOn = false;
    private boolean audioFocusHeld = false;
    private boolean monitoringDevices = false;
    private int lastReportedDeviceId = -1;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
            routeToBestDevice();
            reportActiveDevice();
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
            routeToBestDevice();
            reportActiveDevice();
        }
    };

    /** Arama boyunca odak gasp edilmez; yalnizca diger uygulamalara
     *  karsi sesin kisilmamasini saglar. */
    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        // Arama boyunca odak gasp edilmez; yalnizca diger uygulamalara
        // karsi sesin kisilmamasini saglar.
    };

    private AudioManager audioManager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    /** Bağlı Bluetooth/kablolu çıkış cihazlarını (kulaklık, araç kiti, hoparlör) listeler. */
    private List<AudioDeviceInfo> outputDevices() {
        AudioManager manager = audioManager();
        if (manager == null) return new ArrayList<>();
        AudioDeviceInfo[] all = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        List<AudioDeviceInfo> result = new ArrayList<>();
        for (AudioDeviceInfo device : all) {
            int type = device.getType();
            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                    || type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                result.add(device);
            }
        }
        return result;
    }

    /** TYPE bilgisine göre cihaz kategorisi (JS tarafında simge için). */
    private String deviceKind(AudioDeviceInfo device) {
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                return "bluetooth_a2dp";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                return "bluetooth_sco";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                return "wired";
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE:
                return "earpiece";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
                return "speaker";
            default:
                return "other";
        }
    }

    private String deviceName(AudioDeviceInfo device) {
        CharSequence product = device.getProductName();
        String name = product == null ? "" : product.toString().trim();
        if (!name.isEmpty()) return name;
        String kind = deviceKind(device);
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE:
                return "Ahize";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
                return "Hoparlör";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                return "Kablolu kulaklık";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                return "Bluetooth cihazı";
            default:
                return kind;
        }
    }

    private JSObject deviceJson(AudioDeviceInfo device) {
        JSObject json = new JSObject();
        json.put("id", device.getId());
        json.put("name", deviceName(device));
        json.put("kind", deviceKind(device));
        json.put("address", safeAddress(device));
        json.put("isBluetooth", device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                || device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        return json;
    }

    private String safeAddress(AudioDeviceInfo device) {
        try {
            return String.valueOf(device.getAddress());
        } catch (Exception ex) {
            return "";
        }
    }

    /** Arama sırasında yeni bir BT cihazı bağlandıysa anında ona yönlendir; koptuysa ahize/hoparlöre dön. */
    private void routeToBestDevice() {
        if (!audioFocusHeld) return; // yalnızca aktif arama sırasında otomatik yönlendir
        AudioManager manager = audioManager();
        if (manager == null) return;
        boolean bluetoothConnected = false;
        AudioDeviceInfo wired = null;
        AudioDeviceInfo preferred = null;
        for (AudioDeviceInfo device : outputDevices()) {
            int type = device.getType();
            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                bluetoothConnected = true;
                if (preferred == null) preferred = device;
            } else if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) {
                wired = device;
            }
        }
        // Öncelik: Bluetooth > kablolu kulaklık > kullanıcı seçimi (hoparlör/ahize)
        AudioDeviceInfo target = preferred != null ? preferred : wired;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (target != null) {
                    manager.setCommunicationDevice(target);
                } else if (!speakerOn) {
                    manager.clearCommunicationDevice();
                } else {
                    for (AudioDeviceInfo device : outputDevices()) {
                        if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            manager.setCommunicationDevice(device);
                            break;
                        }
                    }
                }
            } else {
                if (target != null && target.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                    // Eski API'lerde SCO açıkken A2DP müzik çıkışı hoparlöre düşebilir;
                    // arama sesi için SCO yeterlidir.
                    manager.setBluetoothScoOn(bluetoothConnected);
                } else {
                    manager.setBluetoothScoOn(false);
                }
                if (target == null) manager.setSpeakerphoneOn(speakerOn);
            }
        } catch (SecurityException | IllegalArgumentException ignored) {
            // İzin verilmediyse veya cihaz atanamadıysa varsayılan kalır.
        }
    }

    /** Aktif ses çıkışını JS tarafına bildirir (seçici ve otomatik yönlendirme için). */
    private void reportActiveDevice() {
        AudioManager manager = audioManager();
        int activeId = -1;
        String activeKind = "speaker";
        if (manager != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AudioDeviceInfo comm = manager.getCommunicationDevice();
                if (comm != null) {
                    activeId = comm.getId();
                    activeKind = deviceKind(comm);
                }
            } else if (manager.isBluetoothScoOn()) {
                activeKind = "bluetooth_sco";
            } else if (manager.isSpeakerphoneOn()) {
                activeKind = "speaker";
            } else {
                activeKind = "earpiece";
            }
        }
        if (activeId == lastReportedDeviceId) return;
        lastReportedDeviceId = activeId;
        try {
            JSObject payload = new JSObject();
            payload.put("id", activeId);
            payload.put("kind", activeKind);
            notifyListeners(AUDIO_DEVICE_EVENT, payload, false);
        } catch (Exception ignored) {
            // olay tahtası kapalıysa sessiz geç
        }
    }

    private void startAudioDeviceMonitoring() {
        if (monitoringDevices) return;
        AudioManager manager = audioManager();
        if (manager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            manager.registerAudioDeviceCallback(deviceCallback, mainHandler);
            monitoringDevices = true;
        } catch (Exception ignored) {
            // callback desteklenmiyorsa otomatik yönlendirme kapalı kalır
        }
    }

    private void stopAudioDeviceMonitoring() {
        if (!monitoringDevices) return;
        AudioManager manager = audioManager();
        if (manager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                manager.unregisterAudioDeviceCallback(deviceCallback);
            } catch (Exception ignored) {
                // zaten kaldırılmış
            }
        }
        monitoringDevices = false;
        lastReportedDeviceId = -1;
    }

    @Override
    protected void handleOnDestroy() {
        stopAudioDeviceMonitoring();
        super.handleOnDestroy();
    }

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
            AudioManager manager = audioManager();
            if (manager != null) {
                // Modu MODE_NORMAL'a dondurmek WebRTC sesini kulakliga yonlendirmez.
                // Arama boyunca MODE_IN_COMMUNICATION korunur; sadece hoparlor ac/kapat.
                manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    // Ahize ile dış hoparlör arasında anında geçiş (Bluetooth önceliğini korur).
                    if (speakerOn) {
                        boolean routed = false;
                        for (AudioDeviceInfo device : outputDevices()) {
                            if (device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                                    || device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                    || device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                    || device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) {
                                manager.setCommunicationDevice(device);
                                routed = true;
                                break;
                            }
                        }
                        if (!routed) {
                            for (AudioDeviceInfo device : outputDevices()) {
                                if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                    manager.setCommunicationDevice(device);
                                    break;
                                }
                            }
                        }
                    } else {
                        manager.clearCommunicationDevice();
                    }
                } else {
                    manager.setSpeakerphoneOn(speakerOn);
                }
                int max = manager.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL);
                manager.setStreamVolume(AudioManager.STREAM_VOICE_CALL, Math.max(1, max), 0);
            }
            reportActiveDevice();
            call.resolve();
        } catch (Exception ex) {
            call.reject("speaker_failed", ex.getMessage());
        }
    }

    @PluginMethod
    public void callAudio(PluginCall call) {
        try {
            boolean enabled = call.getBoolean("enabled", true);
            AudioManager manager = audioManager();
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
                    startAudioDeviceMonitoring();
                    routeToBestDevice();
                    reportActiveDevice();
                } else {
                    stopAudioDeviceMonitoring();
                    stopBluetoothSco(manager);
                    if (audioFocusHeld) {
                        manager.abandonAudioFocus(focusListener);
                        audioFocusHeld = false;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        try { manager.clearCommunicationDevice(); } catch (Exception ignored) { /* yok sayılır */ }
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

    /** Bağlı Bluetooth/kablolu ses çıkış cihazlarını listeler. */
    @PluginMethod
    public void getBluetoothDevices(PluginCall call) {
        try {
            JSArray devices = new JSArray();
            for (AudioDeviceInfo device : outputDevices()) {
                devices.put(deviceJson(device));
            }
            call.resolve(new JSObject().put("devices", devices));
        } catch (Exception ex) {
            call.reject("bluetooth_devices_failed", ex.getMessage());
        }
    }

    /** Ses çıkışını seçilen cihaza yönlendirir (id -1 ise sistem/otomatik). */
    @PluginMethod
    public void setAudioDevice(PluginCall call) {
        try {
            int id = call.getInt("id", -1);
            AudioManager manager = audioManager();
            if (manager != null) {
                manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    boolean done = false;
                    if (id >= 0) {
                        for (AudioDeviceInfo device : outputDevices()) {
                            if (device.getId() == id) {
                                manager.setCommunicationDevice(device);
                                done = true;
                                break;
                            }
                        }
                    }
                    if (!done) manager.clearCommunicationDevice();
                    speakerOn = false;
                } else {
                    boolean isBluetooth = false;
                    for (AudioDeviceInfo device : outputDevices()) {
                        if (device.getId() == id
                                && (device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                                || device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)) {
                            isBluetooth = true;
                            break;
                        }
                    }
                    if (isBluetooth) {
                        manager.setBluetoothScoOn(true);
                        speakerOn = false;
                    } else {
                        manager.setBluetoothScoOn(false);
                        // id eşleşmiyorsa (ör. ahize/hoparlör) SCO'yu kapatıp varsayılana dön.
                    }
                }
            }
            reportActiveDevice();
            call.resolve();
        } catch (Exception ex) {
            call.reject("audio_device_failed", ex.getMessage());
        }
    }

    private void startBluetoothSco(AudioManager manager) {
        try {
            boolean hasBluetooth = false;
            for (AudioDeviceInfo device : outputDevices()) {
                if (device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                        || device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                    hasBluetooth = true;
                    break;
                }
            }
            if (!hasBluetooth) return;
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
            Intent intent = new Intent(getContext(), KaytomCallService.class);
            // Görüşme yokken (FCM yapılandırılmadığında) WebSocket'i canlı tutan
            // sessiz mod; arama sırasında normal mod kullanılır.
            intent.putExtra(KaytomCallService.EXTRA_KEEPALIVE, call.getBoolean("keepalive", false));
            ContextCompat.startForegroundService(getContext(), intent);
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
                || "contacts".equals(alias)
                || "bluetooth".equals(alias);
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
            case "bluetooth":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    return isGrantedPermission(Manifest.permission.BLUETOOTH_CONNECT)
                            && isGrantedPermission(Manifest.permission.BLUETOOTH_SCAN);
                }
                return true;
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
