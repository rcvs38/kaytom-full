package com.kaytom.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

/**
 * Arama sinyalini ve WebView surecini arka planda/ekran kapaliyken uyutmaz.
 * JS timers ve MQTT/WebRTC soketleri yalnizca uygulama prosessi oncelikli
 * oldugunda calisir; bu yuzden kalici bir bildirim ve partial wake lock kullanir.
 */
public class KaytomCallService extends Service {
    /**
     * Sürümlü kanal kimliği. Eski "kaytom_call_channel" MainActivity tarafından
     * sessiz (setSound yok) oluşturulduğu için Android kanal sesi sonradan
     * değiştirilemiyor ve kilitli ekranda zil çalmıyordu. Yeni kimlik, cihazda
     * bir kez sesli/vibrasyonlu kanal oluşturulmasını garanti eder.
     */
    public static String CHANNEL_ID = "kaytom_call_channel_v2";
    public static final String MESSAGE_CHANNEL_ID = "kaytom_message_channel";
    /** Aktif görüşme sırasında kullanılan sessiz, düşük öncelikli servis kanalı. */
    public static final String SERVICE_CHANNEL_ID = "kaytom_service_channel_v1";
    /** Görüşme yokken WebSocket'i canlı tutan "çevrimiçi" servis modu. */
    public static final String EXTRA_KEEPALIVE = "keepalive";
    private static final int ONGOING_NOTIFICATION_ID = 9101;
    private static final int INCOMING_NOTIFICATION_ID = 9102;
    private static final String WAKE_LOCK_TAG = "Kaytom:CallSignaling";
    /** İlk kurulumdan itibaren paketlenmiş varsayılan arama zili (Zerda). */
    public static final String DEFAULT_CALL_RINGTONE_URI = "android.resource://com.kaytom.app/raw/zerda";

    private PowerManager.WakeLock wakeLock;
    /** true: görüşme yok; yalnızca bildirim/sinyal bağlantısını canlı tutar. */
    private boolean keepaliveMode;

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "KAYTOM Aramaları", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("Gelen aramalar ve arama baglantisi");
                channel.enableVibration(true);
                // Kilitli ekranda bile varsayılan olarak Zerda müziği çalsın.
                channel.setSound(Uri.parse(DEFAULT_CALL_RINGTONE_URI), ringtoneAttrs());
                manager.createNotificationChannel(channel);
            }
        }
    }

    private static AudioAttributes ringtoneAttrs() {
        return new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .build();
    }

    /**
     * Yalnızca AKTİF görüşme sırasında kullanılan servis bildirimi kanalı.
     * Sessizdir: ses yok, titreşim yok, rozet yok. Böylece "bağlantı aktif"
     * bildirimi hiçbir zaman bip sesi çıkarmaz.
     */
    public static void ensureServiceChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(SERVICE_CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        SERVICE_CHANNEL_ID, "KAYTOM Görüşme Servisi", NotificationManager.IMPORTANCE_MIN);
                channel.setDescription("Yalnızca aktif görüşme sırasında gösterilir");
                channel.setSound(null, null);
                channel.enableVibration(false);
                channel.enableLights(false);
                channel.setShowBadge(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
                manager.createNotificationChannel(channel);
            }
        }
    }

    public static void ensureMessageChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(MESSAGE_CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        MESSAGE_CHANNEL_ID, "KAYTOM Mesajlar", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("Yeni mesaj ve bildirimler");
                channel.enableVibration(true);
                manager.createNotificationChannel(channel);
            }
        }
    }

    /**
     * Gelen arama bildiriminde kullanılacak kanal: kullanıcı özel bir ses
     * seçtiyse sürümlü dinamik kanal (kaytom_call_channel_<hash>), yoksa temel
     * kanal. Kanal silinmişse temel kanala güvenli şekilde düşülür.
     */
    public static String callSoundChannelId(Context context) {
        String custom = KaytomSoundsPlugin.storedCallChannel(context);
        return custom != null ? custom : CHANNEL_ID;
    }

    /** Mesaj/bildirim bildirimi için kullanılacak kanal. */
    public static String messageSoundChannelId(Context context) {
        String custom = KaytomSoundsPlugin.storedMessageChannel(context);
        return custom != null ? custom : MESSAGE_CHANNEL_ID;
    }

    private static int pendingIntentFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return flags;
    }

    private static PendingIntent openAppIntent(Context context, int requestCode, String callId, String callerName, String callerPhone, boolean video) {
        // kaytom://call/... URL şeması kullan - Capacitor App plugin bu URL'yi yakalar
        // ve JS tarafına appUrlOpen olayı olarak iletir.
        StringBuilder url = new StringBuilder("kaytom://call/");
        url.append(callId);
        url.append("?kind=").append(video ? "video" : "audio");
        if (callerName != null && !callerName.trim().isEmpty()) {
            url.append("&callerName=").append(Uri.encode(callerName));
        }
        if (callerPhone != null && !callerPhone.trim().isEmpty()) {
            url.append("&callerPhone=").append(Uri.encode(callerPhone));
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.toString()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, pendingIntentFlags());
    }
    
    /** Geriye dönük uyumluluk için eski imza. */
    private static PendingIntent openAppIntent(Context context, int requestCode) {
        return openAppIntent(context, requestCode, "", "", "", false);
    }

    public static Notification ongoingNotification(Context context) {
        ensureServiceChannel(context);
        return serviceNotification(context, "Görüşme sürüyor");
    }

    /**
     * Görüşme yokken kullanılan sessiz bildirim. FCM yapılandırılmadığında
     * uygulama süreci/WebView'in yaşamasını sağlar; gelen arama sinyali
     * WebSocket üzerinden ulaşıp tam ekran arama bildirimini açar.
     */
    public static Notification keepaliveNotification(Context context) {
        ensureServiceChannel(context);
        return serviceNotification(context, "Arka planda çalışıyor · aramalar hazır");
    }

    private static Notification serviceNotification(Context context, String text) {
        return new NotificationCompat.Builder(context, SERVICE_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle("KAYTOM")
                .setContentText(text)
                .setOngoing(true)
                .setSilent(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setSound(null)
                .setVibrate(null)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setContentIntent(openAppIntent(context, 9110))
                .build();
    }

    public static void showIncoming(Context context, String callId, String callerName, String callerPhone, boolean video) {
        ensureChannel(context);
        // Özel ses seçildiyse sürümlü kanal, değilse temel kanal kullanılır.
        // Kanal sesi (setSound) kilitli ekranda bile seçilen tonu çalar.
        String channelId = callSoundChannelId(context);
        PendingIntent open = openAppIntent(context, 9111, callId, callerName, callerPhone, video);
        String title = video ? "Gelen görüntülü arama" : "Gelen sesli arama";
        // Öncelik: görünen isim > telefon numarası > "KAYTOM"
        String displayText = callerName != null && !callerName.trim().isEmpty() ? callerName :
                             (callerPhone != null && !callerPhone.trim().isEmpty() ? callerPhone : "KAYTOM");
        Notification notification = new NotificationCompat.Builder(context, channelId)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle(title)
                .setContentText(displayText)
                .setOngoing(true)
                .setAutoCancel(false)
                .setCategory(Notification.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                // Kanal (API 26+) sesi yönetir; eski sürümlerde bu fallback çalar.
                .setSound(Uri.parse(DEFAULT_CALL_RINGTONE_URI))
                .setVibrate(new long[]{0, 500, 200, 500})
                .setContentIntent(open)
                .setFullScreenIntent(open, true)
                .build();
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(INCOMING_NOTIFICATION_ID, notification);
    }

    /**
     * Eski çağrı uyumluluğu için (parametresiz callerPhone).
     */
    public static void showIncoming(Context context, String callId, String caller, boolean video) {
        showIncoming(context, callId, caller, "", video);
    }

    public static void hideIncoming(Context context) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(INCOMING_NOTIFICATION_ID);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureServiceChannel(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureServiceChannel(this);
        keepaliveMode = intent != null && intent.getBooleanExtra(EXTRA_KEEPALIVE, false);
        startForeground(ONGOING_NOTIFICATION_ID,
                keepaliveMode ? keepaliveNotification(this) : ongoingNotification(this));
        if (keepaliveMode) {
            // Boşta pil tüketimini önle: yalnızca süreç canlı kalsın, CPU uyuyabilir.
            releaseWakeLock();
        } else {
            acquireWakeLock();
        }
        // START_STICKY, kullanıcı uygulamayı kapattıktan sonra servisi diriltiyor
        // ve pil tüketimine neden oluyordu. Görüşme bitince/aidat kapanınca
        // servis kendiliğinden yeniden başlamamalı.
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Recents'ten kaydırıp kapatma: aktif görüşme yoksa servisi ve
        // bildirimleri tamamen temizle.
        releaseWakeLock();
        hideIncoming(this);
        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(ONGOING_NOTIFICATION_ID);
            manager.cancelAll();
        }
        stopForeground(true);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        try {
            PowerManager manager = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (manager == null) return;
            wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG);
            wakeLock.acquire();
        } catch (Exception ignored) {
            wakeLock = null;
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
            // already released
        }
        wakeLock = null;
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        hideIncoming(this);
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
