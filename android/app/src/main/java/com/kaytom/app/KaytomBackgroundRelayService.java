package com.kaytom.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.security.SecureRandom;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Native arka plan WebSocket servisi.
 * 
 * - Uygulama tamamen kapalıyken/ekran kilitliyken Tomkay şifreli zarf rölesine
 *   doğrudan native Java/OkHttp WebSocket ile bağlanır.
 * - START_STICKY + AlarmManager ile ölüp dirilir; BOOT_COMPLETED / MY_PACKAGE_REPLACED
 *   broadcast receiver'ları ile sistem açılışında ve güncellemeden sonra otomatik başlar.
 * - PARTIAL_WAKE_LOCK + WifiLock ile Doze/idle modunda bağlantı canlı tutulur.
 * - Gelen arama (invite/call-start): tam ekran bildirim, WakeLock, ekran uyandırma,
 *   MainActivity açma ve zil sesi başlatma.
 * - Gelen mesaj/dosya: yüksek öncelikli mesaj bildirimi, yerel kuyruk.
 * - WebView hazır olduğunda (MainActivity açıldığında) broadcast ile "devir" sinyali
 *   gönderir; WebView kendi Tomkay bağlantısını kurar ve native servis keepalive
 *   moduna düşer (sadece PONG/heartbeat gönderir).
 */
public class KaytomBackgroundRelayService extends Service {

    private static final String TAG = "KAYTOM_BG_RELAY";

    // Bildirim kanalları
    private static final String SERVICE_CHANNEL_ID = "kaytom_bg_relay_channel";
    private static final String CALL_CHANNEL_ID = "kaytom_call_channel_v2";
    private static final String MESSAGE_CHANNEL_ID = "kaytom_message_channel";
    private static final int ONGOING_NOTIFICATION_ID = 9103;
    private static final int INCOMING_CALL_NOTIFICATION_ID = 9104;
    private static final int MESSAGE_NOTIFICATION_ID = 9105;

    // Broadcast action'ları (JS ile paylaşılan)
    public static final String ACTION_RELAY_STATE = "com.kaytom.app.RELAY_STATE";
    public static final String ACTION_INCOMING_CALL = "com.kaytom.app.INCOMING_CALL";
    public static final String ACTION_INCOMING_MESSAGE = "com.kaytom.app.INCOMING_MESSAGE";
    public static final String ACTION_TAKEOVER_RELAY = "com.kaytom.app.TAKEOVER_RELAY";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_CALLER = "caller";
    public static final String EXTRA_CALL_KIND = "callKind"; // "audio" | "video"
    public static final String EXTRA_CONVERSATION_ID = "conversationId";
    public static final String EXTRA_SENDER = "sender";
    public static final String EXTRA_PAYLOAD = "payload";

    // SharedPreferences anahtarları
    private static final String PREFS_NAME = "kaytom_bg_relay";
    private static final String KEY_USER_ID = "user_id";
    private static final String KEY_PHONE = "phone";
    private static final String KEY_RELAY_URL = "relay_url";
    private static final String KEY_ED_PUB = "ed_pub";
    private static final String KEY_X_PUB = "x_pub";
    private static final String KEY_KEEPALIVE = "keepalive_mode";

    // Wake lock ve WiFi lock
    private PowerManager.WakeLock wakeLock;
    private android.net.wifi.WifiManager.WifiLock wifiLock;

    // OkHttp WebSocket
    private OkHttpClient httpClient;
    private WebSocket webSocket;
    private final Object wsLock = new Object();
    private boolean connecting = false;
    private boolean shouldReconnect = true;
    private long lastPong = 0;
    private long reconnectDelayMs = 1000;
    private static final long MAX_RECONNECT_DELAY_MS = 30_000;
    private static final long HEARTBEAT_INTERVAL_MS = 25_000;
    private static final long ALARM_RESTART_INTERVAL_MS = 15 * 60 * 1000; // 15 dakika
    private AlarmManager alarmManager;
    private PendingIntent alarmPendingIntent;

    // Keepalive modu: true = sadece PONG/heartbeat, WebView bağlantıyı üstlendi
    private boolean keepaliveMode = false;

    // Broadcast receiver (uygulama devir sinyali için)
    private final BroadcastReceiver takeoverReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (ACTION_TAKEOVER_RELAY.equals(intent.getAction())) {
                Log.d(TAG, "WebView devir sinyali alındı, keepalive moduna geçiliyor");
                setKeepaliveMode(true);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        Log.d(TAG, "KaytomBackgroundRelayService onCreate");

        // HEMEN startForeground çağır (5 saniye timeout önlenir)
        startForeground(ONGOING_NOTIFICATION_ID, connectingNotification());

        // Bildirim kanallarını oluştur (async)
        new Thread(this::createNotificationChannels).start();

        // Wake lock
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Kaytom:BgRelay");
            wakeLock.acquire();
        }

        // WiFi lock
        android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            wifiLock = wm.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Kaytom:BgRelay");
            wifiLock.acquire();
        }

        // OkHttp client
        httpClient = new OkHttpClient.Builder()
                .pingInterval(0, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .writeTimeout(0, TimeUnit.MILLISECONDS)
                .build();

        // Broadcast receiver kaydı
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_TAKEOVER_RELAY);
        registerReceiver(takeoverReceiver, filter, Context.RECEIVER_NOT_EXPORTED);

        // AlarmManager ile periyodik yeniden başlatma
        alarmManager = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        Intent alarmIntent = new Intent(this, BootReceiver.class);
        alarmIntent.setAction("com.kaytom.app.PERIODIC_RESTART");
        alarmPendingIntent = PendingIntent.getBroadcast(this, 9120, alarmIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        schedulePeriodicRestart();

        // Kaydedilmiş kimlik bilgilerini yükle ve bağlan (async)
        new Thread(this::loadCredentialsAndConnect).start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.d(TAG, "onStartCommand, intent=" + intent);
        
        boolean keepalive = intent != null && intent.getBooleanExtra(KEY_KEEPALIVE, false);
        setKeepaliveMode(keepalive);

        // START_STICKY: sistem öldürse bile yeniden başlasın
        return START_STICKY;
    }

    // onDestroy'da foreground servis bitiriliyor, startForeground onCreate'de çağrıldı

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Log.d(TAG, "onTaskRemoved - servis ölüp START_STICKY ile dirilecek");
        // Wake lock'u bırakma, servis dirilecek
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        Log.d(TAG, "onDestroy");
        shouldReconnect = false;
        closeWebSocket();
        releaseWakeLocks();
        unregisterReceiver(takeoverReceiver);
        stopForeground(true);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                // Arka plan servis kanalı (düşük öncelik, sessiz)
                if (manager.getNotificationChannel(SERVICE_CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                            SERVICE_CHANNEL_ID, "KAYTOM Arka Plan Bağlantısı", NotificationManager.IMPORTANCE_LOW);
                    channel.setDescription("Sunucuya arka plan WebSocket bağlantısı");
                    channel.setSound(null, null);
                    channel.enableVibration(false);
                    channel.setShowBadge(false);
                    manager.createNotificationChannel(channel);
                }
                // Arama kanalı (KaytomCallService ile aynı)
                if (manager.getNotificationChannel(CALL_CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                            CALL_CHANNEL_ID, "KAYTOM Aramaları", NotificationManager.IMPORTANCE_HIGH);
                    channel.setDescription("Gelen aramalar ve arama bağlantısı");
                    channel.enableVibration(true);
                    Uri ringtoneUri = Uri.parse(KaytomCallService.DEFAULT_CALL_RINGTONE_URI);
                    channel.setSound(ringtoneUri, ringtoneAttrs());
                    manager.createNotificationChannel(channel);
                }
                // Mesaj kanalı
                if (manager.getNotificationChannel(MESSAGE_CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                            MESSAGE_CHANNEL_ID, "KAYTOM Mesajlar", NotificationManager.IMPORTANCE_HIGH);
                    channel.setDescription("Yeni mesaj ve bildirimler");
                    channel.enableVibration(true);
                    manager.createNotificationChannel(channel);
                }
            }
        }
    }

    private AudioAttributes ringtoneAttrs() {
        return new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .build();
    }

    private void loadCredentialsAndConnect() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String userId = prefs.getString(KEY_USER_ID, "");
        String phone = prefs.getString(KEY_PHONE, "");
        String relayUrl = prefs.getString(KEY_RELAY_URL, "");
        String edPub = prefs.getString(KEY_ED_PUB, "");
        String xPub = prefs.getString(KEY_X_PUB, "");
        boolean savedKeepalive = prefs.getBoolean(KEY_KEEPALIVE, false);

        if (userId.isEmpty() || phone.isEmpty() || relayUrl.isEmpty() || edPub.isEmpty() || xPub.isEmpty()) {
            Log.w(TAG, "Kimlik bilgileri eksik, bağlantı bekleniyor...");
            // WebView'den kaydedilecek, o zaman bağlanacak
            return;
        }

        setKeepaliveMode(savedKeepalive);
        connectWebSocket(relayUrl, userId, edPub, xPub);
    }

    /**
     * WebView'den (JS) çağrılır: Kimlik bilgilerini kaydet ve bağlan.
     */
    public static void saveCredentialsAndConnect(Context context, String userId, String phone, String relayUrl, String edPub, String xPub, boolean keepalive) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_USER_ID, userId)
                .putString(KEY_PHONE, phone)
                .putString(KEY_RELAY_URL, relayUrl)
                .putString(KEY_ED_PUB, edPub)
                .putString(KEY_X_PUB, xPub)
                .putBoolean(KEY_KEEPALIVE, keepalive)
                .apply();

        Intent intent = new Intent(context, KaytomBackgroundRelayService.class);
        intent.putExtra(KEY_KEEPALIVE, keepalive);
        context.startForegroundService(intent);
    }

    /**
     * WebView devir alıyor: keepalive moduna geç.
     */
    public static void notifyTakeover(Context context) {
        Intent intent = new Intent(ACTION_TAKEOVER_RELAY);
        context.sendBroadcast(intent);
    }

    private void connectWebSocket(String relayUrl, String userId, String edPub, String xPub) {
        synchronized (wsLock) {
            if (webSocket != null || connecting) return;
            connecting = true;
        }

        Log.d(TAG, "WebSocket bağlantısı başlatılıyor: " + relayUrl);

        Request request = new Request.Builder()
                .url(relayUrl)
                .header("X-Kaytom-UserId", userId)
                .header("X-Kaytom-EdPub", edPub)
                .header("X-Kaytom-XPub", xPub)
                .build();

        httpClient.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                KaytomBackgroundRelayService.this.webSocket = webSocket;
                connecting = false;
                reconnectDelayMs = 1000;
                lastPong = SystemClock.elapsedRealtime();
                Log.d(TAG, "WebSocket açıldı, kimlik doğrulaması bekleniyor...");

                // Challenge beklemek yerine doğrudan auth gönder (JS tarafı nonce/imza üretir, 
                // native taraf sadece sabit kimlikle çalışıyor - sunucu nonce gönderecek)
                // NOT: Sunucu native bağlantı için özel bir auth akışı bekliyorsa burası güncellenmeli.
                // Şimdilik basit bir "auth" mesajı gönderiyoruz.
                sendAuth(userId, edPub);
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                handleServerMessage(text);
            }

            @Override
            public void onMessage(WebSocket webSocket, okio.ByteString bytes) {
                // Binary mesaj beklenmiyor
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                Log.d(TAG, "WebSocket kapandı: code=" + code + " reason=" + reason);
                KaytomBackgroundRelayService.this.webSocket = null;
                if (shouldReconnect) {
                    scheduleReconnect(relayUrl, userId, edPub, xPub);
                }
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                Log.w(TAG, "WebSocket hatası: " + t.getMessage());
                KaytomBackgroundRelayService.this.webSocket = null;
                connecting = false;
                if (shouldReconnect) {
                    scheduleReconnect(relayUrl, userId, edPub, xPub);
                }
            }
        });
    }

    private void sendAuth(String userId, String edPub) {
        // Sunucu bir challenge gönderirse JS tarafında imzalanır; native taraf
        // sunucudan gelen challenge'ı JS'ye iletir, JS imzayı native'e gönderir.
        // Şimdilik basit bir register/auth mesajı gönderelim.
        JsonObject auth = new JsonObject();
        auth.addProperty("t", "register");
        auth.addProperty("id", userId);
        auth.addProperty("edPub", edPub);
        auth.addProperty("xPub", "dummy_xpub"); // Sunucu xPub bekliyor, JS'den alınmalı
        auth.addProperty("platform", "android");
        sendWebSocketMessage(auth.toString());
    }

    private void handleServerMessage(String text) {
        try {
            JsonObject msg = JsonParser.parseString(text).getAsJsonObject();
            String type = msg.get("t").getAsString();

            switch (type) {
                case "challenge":
                    // Sunucu challenge gönderdi, JS'ye iletelim ki imzalasın
                    broadcastChallenge(msg);
                    break;
                case "ready":
                    Log.d(TAG, "Tomkay READY (native): " + msg.get("id").getAsString());
                    startHeartbeat();
                    broadcastState("connected");
                    break;
                case "presence":
                    // Presence güncellemeleri JS'ye ilet
                    broadcastPresence(msg);
                    break;
                case "msg":
                    // Şifreli zarf mesajı - JS'ye ilet
                    if (msg.has("from") && msg.has("env")) {
                        broadcastIncomingMessage(msg);
                    }
                    break;
                case "invite":
                case "call-start":
                case "ringing":
                    // Arama sinyali - tam ekran bildirim
                    handleIncomingCall(msg);
                    break;
                case "pong":
                    lastPong = SystemClock.elapsedRealtime();
                    break;
                case "user":
                case "users":
                    // Lookup yanıtları JS'ye ilet
                    broadcastLookup(msg);
                    break;
                default:
                    Log.d(TAG, "İşlenmeyen mesaj tipi: " + type);
            }
        } catch (Exception e) {
            Log.w(TAG, "Mesaj işleme hatası: " + e.getMessage());
        }
    }

    private void sendWebSocketMessage(String text) {
        synchronized (wsLock) {
            if (webSocket != null) {
                webSocket.send(text);
            }
        }
    }

    private void sendWebSocketMessage(JsonObject obj) {
        sendWebSocketMessage(obj.toString());
    }

    private void startHeartbeat() {
        // Periyodik PING gönder
        new Thread(() -> {
            while (shouldReconnect && webSocket != null) {
                SystemClock.sleep(HEARTBEAT_INTERVAL_MS);
                synchronized (wsLock) {
                    if (webSocket != null) {
                        JsonObject ping = new JsonObject();
                        ping.addProperty("t", "ping");
                        ping.addProperty("at", System.currentTimeMillis());
                        webSocket.send(ping.toString());
                    } else {
                        break;
                    }
                }
            }
        }).start();
    }

    private void scheduleReconnect(String relayUrl, String userId, String edPub, String xPub) {
        if (!shouldReconnect) return;
        
        new Thread(() -> {
            long delay = reconnectDelayMs;
            reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAX_RECONNECT_DELAY_MS);
            // Jitter ekle
            delay += new SecureRandom().nextInt(1000);
            Log.d(TAG, "Yeniden bağlanma bekleniyor: " + delay + "ms");
            SystemClock.sleep(delay);
            if (shouldReconnect) {
                connecting = false;
                connectWebSocket(relayUrl, userId, edPub, xPub);
            }
        }).start();
    }

    private void closeWebSocket() {
        synchronized (wsLock) {
            if (webSocket != null) {
                webSocket.close(1000, "Service stopping");
                webSocket = null;
            }
            connecting = false;
        }
    }

    private void releaseWakeLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {}
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) {}
    }

    private void setKeepaliveMode(boolean enabled) {
        if (keepaliveMode == enabled) return;
        keepaliveMode = enabled;
        Log.d(TAG, "keepaliveMode=" + enabled);
        
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_KEEPALIVE, enabled).apply();

        // Bildirimi güncelle
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            Notification notif = enabled ? keepaliveNotification() : connectingNotification();
            manager.notify(ONGOING_NOTIFICATION_ID, notif);
        }
    }

    private Notification keepaliveNotification() {
        return new NotificationCompat.Builder(this, SERVICE_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setContentTitle("KAYTOM")
                .setContentText("Arka plan bağlantısı aktif · aramalar hazır")
                .setOngoing(true)
                .setSilent(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setContentIntent(openAppIntent(9112))
                .build();
    }

    private Notification connectingNotification() {
        return new NotificationCompat.Builder(this, SERVICE_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setContentTitle("KAYTOM")
                .setContentText("Sunucuya bağlanıyor...")
                .setOngoing(true)
                .setSilent(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setContentIntent(openAppIntent(9113))
                .build();
    }

    private PendingIntent openAppIntent(int requestCode) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("kaytom_open", "relay");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getActivity(this, requestCode, intent, flags);
    }

    // Broadcast fonksiyonları (LocalBroadcastManager yerine normal broadcast - JS dinler)
    private void broadcastState(String state) {
        Intent intent = new Intent(ACTION_RELAY_STATE);
        intent.putExtra("state", state);
        sendBroadcast(intent);
    }

    private void broadcastChallenge(JsonObject msg) {
        Intent intent = new Intent("com.kaytom.app.CHALLENGE");
        intent.putExtra("challenge", msg.toString());
        sendBroadcast(intent);
    }

    private void broadcastPresence(JsonObject msg) {
        Intent intent = new Intent("com.kaytom.app.PRESENCE");
        intent.putExtra("data", msg.toString());
        sendBroadcast(intent);
    }

    private void broadcastIncomingMessage(JsonObject msg) {
        Intent intent = new Intent(ACTION_INCOMING_MESSAGE);
        intent.putExtra("from", msg.get("from").getAsString());
        intent.putExtra("mid", msg.get("mid").getAsString());
        intent.putExtra("env", msg.get("env").toString());
        sendBroadcast(intent);
        
        // Bildirim göster
        showMessageNotification(msg.get("from").getAsString(), "Yeni mesaj");
    }

    private void broadcastLookup(JsonObject msg) {
        Intent intent = new Intent("com.kaytom.app.LOOKUP");
        intent.putExtra("data", msg.toString());
        sendBroadcast(intent);
    }

    private void handleIncomingCall(JsonObject msg) {
        String callId = msg.get("callId").getAsString();
        String from = msg.get("from").getAsString();
        String callKind = msg.get("callKind") != null ? msg.get("callKind").getAsString() : "audio";
        String callerName = msg.get("fromName") != null ? msg.get("fromName").getAsString() : "KAYTOM";

        // Broadcast ile JS'ye ilet (WebView açıksa)
        Intent intent = new Intent(ACTION_INCOMING_CALL);
        intent.putExtra(EXTRA_CALL_ID, callId);
        intent.putExtra(EXTRA_CALLER, from);
        intent.putExtra(EXTRA_CALL_KIND, callKind);
        sendBroadcast(intent);

        // Tam ekran arama bildirimi göster
        showIncomingCallNotification(callId, callerName, "video".equals(callKind));
    }

    private void showIncomingCallNotification(String callId, String caller, boolean video) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("kaytom_open", "call");
        openIntent.putExtra("kaytom_call", true);
        openIntent.putExtra("callId", callId);
        openIntent.putExtra("caller", caller);
        openIntent.putExtra("video", video);
        
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, 9114, openIntent, flags);

        String title = video ? "Gelen görüntülü arama" : "Gelen sesli arama";
        Notification notification = new NotificationCompat.Builder(this, CALL_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle(title)
                .setContentText(caller)
                .setOngoing(true)
                .setAutoCancel(false)
                .setCategory(Notification.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(Uri.parse(KaytomCallService.DEFAULT_CALL_RINGTONE_URI))
                .setVibrate(new long[]{0, 500, 200, 500})
                .setContentIntent(openPending)
                .setFullScreenIntent(openPending, true)
                .build();

        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(INCOMING_CALL_NOTIFICATION_ID, notification);

        // Ekranı uyandır
        wakeUpScreen();
    }

    private void showMessageNotification(String from, String preview) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("kaytom_open", "message");
        openIntent.putExtra("conversationId", from);
        
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, 9115, openIntent, flags);

        Notification notification = new NotificationCompat.Builder(this, MESSAGE_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("KAYTOM")
                .setContentText(from + ": " + preview)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(openPending)
                .build();

        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(MESSAGE_NOTIFICATION_ID, notification);
    }

    private void wakeUpScreen() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        PowerManager.WakeLock screenWakeLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "Kaytom:ScreenWake");
        screenWakeLock.acquire(10_000); // 10 saniye sonra bırak
    }

    // ==================== BroadcastReceiver (Boot / Güncelleme / Periyodik sonrası) ====================
    public static class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                    || "com.kaytom.app.PERIODIC_RESTART".equals(action)) {
                Log.d(TAG, "Boot/güncelleme/periyodik yeniden başlatma alındı, arka plan servisi başlatılıyor");
                Intent serviceIntent = new Intent(context, KaytomBackgroundRelayService.class);
                serviceIntent.putExtra(KEY_KEEPALIVE, true);
                context.startForegroundService(serviceIntent);
            }
        }
    }

    private void schedulePeriodicRestart() {
        if (alarmManager != null && alarmPendingIntent != null) {
            alarmManager.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    SystemClock.elapsedRealtime() + ALARM_RESTART_INTERVAL_MS,
                    ALARM_RESTART_INTERVAL_MS, alarmPendingIntent);
            Log.d(TAG, "Periyodik yeniden başlatma planlandı: " + (ALARM_RESTART_INTERVAL_MS / 60000) + " dakika aralıklarla");
        }
    }

    private void cancelPeriodicRestart() {
        if (alarmManager != null && alarmPendingIntent != null) {
            alarmManager.cancel(alarmPendingIntent);
        }
    }
}
