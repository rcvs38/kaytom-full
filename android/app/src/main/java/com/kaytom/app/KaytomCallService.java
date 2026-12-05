package com.kaytom.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;

/**
 * Arama sinyalini ve WebView surecini arka planda/ekran kapaliyken uyutmaz.
 * JS timers ve MQTT/WebRTC soketleri yalnizca uygulama prosessi oncelikli
 * oldugunda calisir; bu yuzden kalici bir bildirim ve partial wake lock kullanir.
 */
public class KaytomCallService extends Service {
    public static final String CHANNEL_ID = "kaytom_call_channel";
    public static final String MESSAGE_CHANNEL_ID = "kaytom_message_channel";
    private static final int ONGOING_NOTIFICATION_ID = 9101;
    private static final int INCOMING_NOTIFICATION_ID = 9102;
    private static final String WAKE_LOCK_TAG = "Kaytom:CallSignaling";

    private PowerManager.WakeLock wakeLock;

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "KAYTOM Aramaları", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("Gelen aramalar ve arama baglantisi");
                channel.enableVibration(true);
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

    private static PendingIntent openAppIntent(Context context, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("kaytom_open", "call");
        intent.putExtra("kaytom_call", true);
        return PendingIntent.getActivity(context, requestCode, intent, pendingIntentFlags());
    }

    public static Notification ongoingNotification(Context context) {
        ensureChannel(context);
        return new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle("KAYTOM")
                .setContentText("Arama bağlantısı aktif")
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(openAppIntent(context, 9110))
                .build();
    }

    public static void showIncoming(Context context, String callId, String caller, boolean video) {
        ensureChannel(context);
        // Özel ses seçildiyse sürümlü kanal, değilse temel kanal kullanılır.
        // Kanal sesi (setSound) kilitli ekranda bile seçilen tonu çalar.
        String channelId = callSoundChannelId(context);
        PendingIntent open = openAppIntent(context, 9111);
        String title = video ? "Gelen görüntülü arama" : "Gelen sesli arama";
        String text = caller == null || caller.trim().isEmpty() ? "KAYTOM" : caller;
        Notification notification = new NotificationCompat.Builder(context, channelId)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setAutoCancel(false)
                .setCategory(Notification.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                // Kanal (API 26+) sesi yönetir; eski sürümlerde bu fallback çalar.
                .setSound(Settings.System.DEFAULT_RINGTONE_URI)
                .setVibrate(new long[]{0, 500, 200, 500})
                .setContentIntent(open)
                .setFullScreenIntent(open, true)
                .addAction(android.R.drawable.ic_menu_call, "Aç", open)
                .build();
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(INCOMING_NOTIFICATION_ID, notification);
    }

    public static void hideIncoming(Context context) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(INCOMING_NOTIFICATION_ID);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel(this);
        startForeground(ONGOING_NOTIFICATION_ID, ongoingNotification(this));
        acquireWakeLock();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannel(this);
        startForeground(ONGOING_NOTIFICATION_ID, ongoingNotification(this));
        acquireWakeLock();
        return START_STICKY;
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
