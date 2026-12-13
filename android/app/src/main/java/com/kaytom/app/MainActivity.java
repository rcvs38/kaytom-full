package com.kaytom.app;

import android.Manifest;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.util.Log;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;

// Push Notifications için
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Notification;
import android.net.Uri;
import android.media.AudioAttributes;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;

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

    // İlk açılış izin sihirbazı: kilit ekranında arama gelmesini engelleyen
    // kritik sistem/pil izinlerini sırayla sorar ve ilgili sistem ekranını açar.
    private KaytomPermissionWizard permissionWizard;
    /** Fallback dialog Runnable referansı — onDestroy'da iptal edilebilmesi için. */
    private Runnable fullscreenFallbackRunnable;

    private final ActivityResultLauncher<String[]> captureLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onCapturePermissionsResult);

    private final ActivityResultLauncher<String[]> locationLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onLocationPermissionsResult);

    // Android 13+ bildirim (POST_NOTIFICATIONS) izni: sihirbaz "Devam Et" dediğinde
    // bu launcher ile sistem izin penceresi açılır; sonuç sihirbaza geri verilir.
    private final ActivityResultLauncher<String> notificationPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            granted -> {
                if (permissionWizard != null) permissionWizard.onNotificationResult(granted);
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Kilit ekranında/ekran kapalıyken gelen arama (FULL_SCREEN_INTENT)
        // bu aktiviteyi açtığında ekranı uyandır ve kilit ekranı üzerinde göster.
        // Android 12+ (API 31) için setShowWhenLocked/setTurnScreenOn çağrıları
        // manifest showWhenLocked/turnScreenOn ile birlikte garanti sağlar.
        setShowWhenLocked(true);
        setTurnScreenOn(true);
        wakeScreen();

        // Yalnizca debug derlemesinde WebView'u Chrome DevTools ile incelemeye
        // izin ver; yayin (release) derlemesinde uzaktan hata ayiklama kapali kalir.
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) {
            WebView.setWebContentsDebuggingEnabled(true);
            Log.i(TAG, "WebView remote debugging enabled (debug build)");
        }
        
        // Arama için yüksek öncelikli bildirim kanalı oluştur (Android 8.0+)
        createCallNotificationChannel();
        // Önceki sürümden kalan kalıcı "bağlantı aktif" (id 9101) bildirimi
        // uygulama güncellendikten sonra da görünebilir; açılışta temizle.
        try {
            NotificationManager staleManager = getSystemService(NotificationManager.class);
            if (staleManager != null) staleManager.cancel(9101);
        } catch (Exception ignored) {
            // NotificationManager yoksa yapılacak bir şey yok.
        }
        // Capacitor eklentileri Bridge olusturulmadan once kaydedilir; cap sync
        // capacitor.plugins.json dosyasini yeniden urettigi icin yerel eklentiyi
        // burada register etmek zorunludur.
        registerPlugin(KaytomPermissionsPlugin.class);
        registerPlugin(KaytomNetworkPlugin.class);
        registerPlugin(KaytomRelayPlugin.class);
        registerPlugin(KaytomPushPlugin.class);
        registerPlugin(KaytomMediaPlugin.class);
        registerPlugin(KaytomSoundsPlugin.class);
        registerPlugin(KaytomUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        // İlk açılış izin sihirbazı: eksik kritik izinleri sırayla sorar.
        permissionWizard = new KaytomPermissionWizard(this, notificationPermissionLauncher);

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
    
    /**
     * Arama için yüksek öncelikli bildirim kanalı oluşturur.
     * Bu kanal FULL_SCREEN_INTENT ve yüksek öncelikli ses ile arama bildirimleri için kullanılır.
     */
    private void createCallNotificationChannel() {
        // Android 8.0 (Oreo) ve üstü için notification channel gerekli
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager notificationManager = getSystemService(NotificationManager.class);
            if (notificationManager == null) {
                Log.w(TAG, "NotificationManager null, channel oluşturulamadı");
                return;
            }
            
            // Sürümlü arama kanalı: eski "kaytom_call_channel" sessiz oluşturulduğu
            // için (kanal sesi sonradan değiştirilemez) kilitli ekranda zil
            // çalmıyordu. Yeni kimlik her cihazda sesli kanal oluşturur.
            final String channelId = "kaytom_call_channel_v2";
            NotificationChannel existingChannel = notificationManager.getNotificationChannel(channelId);
            // Eski/bozuk sessiz kanal kaldıysa silip yeniden oluştur.
            if (existingChannel != null && existingChannel.getSound() == null) {
                try {
                    notificationManager.deleteNotificationChannel(channelId);
                    existingChannel = null;
                    Log.i(TAG, "Sessiz arama kanalı silindi, sesli kanal yeniden oluşturulacak");
                } catch (Exception ignored) {
                    // Silinemezse mevcut kanal korunur.
                }
            }
            if (existingChannel != null) {
                Log.i(TAG, "Arama bildirim kanalı zaten mevcut (sesli)");
                return;
            }

            try {
                // Yüksek öncelikli arama kanalı oluştur
                NotificationChannel callChannel = new NotificationChannel(
                    channelId,
                    "KAYTOM Aramaları",
                    NotificationManager.IMPORTANCE_HIGH
                );
                
                // Kanal ayarları
                callChannel.setDescription("Gelen sesli/görüntülü arama bildirimleri");
                callChannel.enableLights(true);
                callChannel.enableVibration(true);
                callChannel.setLightColor(0xFF00B4D8); // KAYTOM mavi rengi
                callChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                
                // FULL_SCREEN_INTENT izni - ekran kapalıyken/kilitliyken tam ekran bildirim
                callChannel.setAllowBubbles(false);
                
                // Ses özellikleri
                AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .build();
                // Paketlenmiş varsayılan arama zili (Zerda) — kilitli ekranda da çalar.
                callChannel.setSound(
                    Uri.parse("android.resource://" + getPackageName() + "/raw/zerda"),
                    audioAttributes
                );
                
                // Bildirim önceliği
                callChannel.setImportance(NotificationManager.IMPORTANCE_HIGH);
                callChannel.setBypassDnd(true); // Rahatsız etme modunu atla
                
                // Kanalı oluştur
                notificationManager.createNotificationChannel(callChannel);
                Log.i(TAG, "Arama bildirim kanalı oluşturuldu: " + channelId);
                
            } catch (Exception e) {
                Log.e(TAG, "Arama bildirim kanalı oluşturma hatası", e);
            }
        }
    }

    /** Ekran kapalıyken gelen arama için cihazı kısa süre uyandırır. */
    @SuppressWarnings("deprecation")
    private void wakeScreen() {
        try {
            PowerManager manager = (PowerManager) getSystemService(POWER_SERVICE);
            if (manager == null) return;
            PowerManager.WakeLock wakeLock = manager.newWakeLock(
                    PowerManager.FULL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                    "kaytom:incoming-call");
            wakeLock.acquire(3000);
        } catch (Exception ignored) {
            // FULL_WAKE_LOCK yoksa setShowWhenLocked/setTurnScreenOn yine de yeterli
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // İlk açılış izin sihirbazı. Gelen arama (kaytom_call) ile açıldıysa
        // arama ekranını bölmemek için atlanır; web yüklendikten hemen sonra
        // sıradaki eksik kritik izin sorulur.
        if (permissionWizard == null) return;
        Intent intent = getIntent();
        if (intent != null && intent.getBooleanExtra("kaytom_call", false)) return;
        getWindow().getDecorView().postDelayed(() -> {
            if (!isFinishing() && !isDestroyed()) permissionWizard.onActivityResumed();
        }, 700);

        // Fallback: Android 14+ (API 34) FULL_SCREEN_INTENT izni için kalıcı tek seferlik kontrol.
        // Sihirbaz (KaytomPermissionWizard) bu izni zaten 3. adımda sorar; ancak kullanıcı
        // sihirbazı atladıysa veya "Şimdi Değil" dediyse, bu yedek kontrole düşer.
        // SharedPreferences ile uygulama ömrü boyunca sadece bir kez gösterilir.
        fullscreenFallbackRunnable = () -> {
            if (!isFinishing() && !isDestroyed()) checkFullScreenIntentFallback();
        };
        getWindow().getDecorView().postDelayed(fullscreenFallbackRunnable, 1200);
    }

    /**
     * Android 14+ (API 34) için USE_FULL_SCREEN_INTENT izni kalıcı fallback kontrolü.
     * - Sadece API 34+ cihazlarda çalışır.
     * - NotificationManager.canUseFullScreenIntent() false ise ve daha önce gösterilmemişse dialog açar.
     * - KaytomPermissionWizard bu izni zaten 3. adımda sorar; bu fonksiyon sihirbaz bittikten/atlandıktan
     *   sonra yedek olarak devreye girer (dialog çakışmasını önlemek için 1.2 sn gecikme).
     * - SharedPreferences (kaytom_permission_wizard / fullscreen_fallback_shown) ile bir kez gösterilir.
     * - Flag dialog.show() HEMEN ÖNCESINE yazılır (geri tuşunda tekrar açılmasın).
     */
    private void checkFullScreenIntentFallback() {
        if (Build.VERSION.SDK_INT < 34) return; // Sadece Android 14+

        // Sihirbaz hala bir dialog gösteriyorsa bekle;
        // onActivityResumed tekrar çağrılacak ve fallback tekrar tetiklenecek.
        if (permissionWizard != null && permissionWizard.isShowing()) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences("kaytom_permission_wizard", MODE_PRIVATE);
        if (prefs.getBoolean("fullscreen_fallback_shown", false)) return;

        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.canUseFullScreenIntent()) return; // İzin zaten verilmiş

        // Flag'i dialog gösterildikten ÖNCE yaz (geri tuşunda tekrar açılmasın).
        prefs.edit().putBoolean("fullscreen_fallback_shown", true).apply();

        // Dialog göster
        new AlertDialog.Builder(this, R.style.AppTheme_WizardDialog)
                .setTitle("Tam Ekran Bildirim İzni")
                .setMessage("Kilit ekranında arama ekranının tam ekran açılabilmesi için KAYTOM'un tam ekran bildirim kullanmasına izin verin. "
                        + "Açılan ayar sayfasında 'İzin Ver' / 'Allow' seçeneğini işaretleyin.")
                .setCancelable(false)
                .setPositiveButton("Aç", (dialog, which) -> {
                    try {
                        Intent fs = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                        fs.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(fs);
                    } catch (ActivityNotFoundException e) {
                        // Bazı cihazlarda ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT desteklenmeyebilir;
                        // uygulama detay ayarlarına düş.
                        try {
                            Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            fallback.setData(Uri.parse("package:" + getPackageName()));
                            startActivity(fallback);
                        } catch (Exception ex) {
                            Log.w(TAG, "Full-screen intent ayar sayfası açılamadı (fallback de başarısız)", ex);
                        }
                    } catch (Exception e) {
                        Log.w(TAG, "Full-screen intent ayar sayfası açılamadı", e);
                    }
                })
                .setNegativeButton("Şimdi Değil", (dialog, which) -> {
                    // Flag zaten yazıldı; bir şey yapmaya gerek yok.
                })
                .show();
    }

    @Override
    public void onDestroy() {
        // Pending fallback callback'i iptal et (Activity yok edilirken dialog açılmasın).
        if (fullscreenFallbackRunnable != null) {
            getWindow().getDecorView().removeCallbacks(fullscreenFallbackRunnable);
            fullscreenFallbackRunnable = null;
        }
        if (permissionWizard != null) permissionWizard.dismissDialog();
        // Uygulama tamamen kapatılıyorsa (son uygulamalardan kaydırma dahil)
        // bildirimleri ve arka plan servisini temizle.
        if (isFinishing()) cleanupOnExit();
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra("kaytom_call", false)) {
            wakeScreen();
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
    }

    /**
     * Kullanıcı uygulamayı son uygulamalar ekranından kaydırıp kapattığında
     * Activity yok edilir. Aktif görüşme yoksa tüm bildirimleri ve arka plan
     * servisini temizle; böylece üst bildirim çubuğunda simge kalmaz.
     * (Servis tarafındaki asıl temizlik KaytomCallService.onTaskRemoved'da.)
     */
    private void cleanupOnExit() {
        try {
            NotificationManager notificationManager = getSystemService(NotificationManager.class);
            if (notificationManager != null) {
                notificationManager.cancelAll();
                Log.i(TAG, "Tüm bildirimler temizlendi (uygulama kapatıldı)");
            }
            stopService(new Intent(this, KaytomCallService.class));
            Log.i(TAG, "KaytomCallService durduruldu (uygulama kapatıldı)");
        } catch (Exception e) {
            Log.e(TAG, "Kapatma temizlik hatası", e);
        }
    }
}
