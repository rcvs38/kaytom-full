package com.kaytom.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.util.Map;

/**
 * FCM'nin yüksek öncelikli veri mesajlarını alır. Uygulama kapalıyken bile
 * gelen arama bildirimi tam ekran intent ile açılır; gerçek şifreli sinyal
 * uygulama Tomkay WebSocket'e yeniden bağlandığında gelir.
 */
public class KaytomFirebaseMessagingService extends FirebaseMessagingService {
    private static final int MESSAGE_NOTIFICATION_ID = 9103;

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        JSONObject payload = new JSONObject(data);
        KaytomPushPlugin.storePending(this, payload);

        String kind = payload.optString("kind", "");
        String type = payload.optString("type", "");
        String callId = payload.optString("callId", "");
        String fromName = payload.optString("fromName", "");
        // Sunucu FCM v1 "from" ayrılmış anahtarını kullanamıyor; arayan kimliği
        // "caller" başlığında gelir (geriye dönük uyum için "from" da denenir).
        if (fromName.isEmpty()) fromName = payload.optString("caller", "");
        if (fromName.isEmpty()) fromName = payload.optString("from", "");
        boolean video = "video".equals(payload.optString("callKind", ""))
                || "video".equals(payload.optString("callType", ""));

        if ("call".equals(kind) || "kaytom-call".equals(type)) {
            KaytomCallService.showIncoming(this, callId, fromName, video);
            return;
        }
        showMessage(payload.optString("fromName", "KAYTOM"), payload.optString("preview", "Yeni KAYTOM mesajı"));
    }

    @Override
    public void onNewToken(String token) {
        KaytomPushPlugin.storeToken(this, token);
    }

    private void showMessage(String title, String body) {
        KaytomCallService.ensureMessageChannel(this);
        // Özel mesaj sesi seçildiyse sürümlü kanal kullanılır.
        String channelId = KaytomCallService.messageSoundChannelId(this);
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.putExtra("kaytom_open", "chat");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = PendingIntent.getActivity(this, 9112, intent, flags);
        Notification notification = new NotificationCompat.Builder(this, channelId)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(title == null || title.isEmpty() ? "KAYTOM" : title)
                .setContentText(body)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(Settings.System.DEFAULT_NOTIFICATION_URI)
                .setVibrate(new long[]{0, 300, 200, 300})
                .setAutoCancel(true)
                .setContentIntent(open)
                .build();
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(MESSAGE_NOTIFICATION_ID, notification);
    }
}
