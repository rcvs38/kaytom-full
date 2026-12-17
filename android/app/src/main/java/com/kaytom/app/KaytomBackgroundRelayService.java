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
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.KeyFactory;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.InvalidKeySpecException;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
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
 * 
 * PROTOCOL (WebView client ile birebir aynı):
 * 1. Connect with headers: X-Kaytom-UserId, X-Kaytom-EdPub, X-Kaytom-XPub
 * 2. Server sends: {t:"challenge", nonce:"base64"}
 * 3. Client sends: {t:"register", id, edPub, xPub, recovery, r:N}
 * 4. Server responds: {t:"registered", id, r:N}
 * 5. Client signs nonce with Ed25519, sends: {t:"auth", id, sig, platform, r:N}
 * 6. Server responds: {t:"ready", queued:0, id, r:N}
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
    private static final String KEY_ED_PRIV = "ed_priv";
    private static final String KEY_X_PUB = "x_pub";
    private static final String KEY_X_PRIV = "x_priv";
    private static final String KEY_KEEPALIVE = "keepalive_mode";
    private static final String KEY_NTFY_TOPIC = "ntfy_topic";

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

    // Ed25519 özel anahtarı (raw 32 bytes) - Java tarafında challenge imzalamak için
    private byte[] edPrivKey = null;
    // X25519 özel anahtarı (raw 32 bytes) - Java tarafında şifreli zarfları çözmek için
    private byte[] xPrivKey = null;
    private String ntfyTopic = null;
    private okhttp3.WebSocket ntfyWebSocket = null;

    // Request/Response eşleştirme için
    private int requestCounter = 0;
    private final java.util.Map<Integer, java.util.function.Consumer<JsonObject>> pendingRequests = new java.util.concurrent.ConcurrentHashMap<>();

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

    /**
     * ntfy.sh / Self-hosted ntfy SSE/WebSocket dinleyicisini başlatır.
     * Boş bırakılırsa hiçbir etki etmez.
     */
    private void startNtfyListener() {
        if (ntfyTopic == null || ntfyTopic.isEmpty()) return;
        
        String ntfyUrl = ntfyTopic;
        if (!ntfyUrl.startsWith("http")) {
            // Sadece topic adı verilmişse ntfy.sh varsayılanını kullan
            ntfyUrl = "https://ntfy.sh/" + ntfyUrl + "/ws";
        } else if (!ntfyUrl.contains("/ws")) {
            // HTTP URL verilmişse WebSocket'e çevir
            ntfyUrl = ntfyUrl.replace("http:", "ws:").replace("https:", "wss:");
            if (!ntfyUrl.endsWith("/ws")) {
                ntfyUrl = ntfyUrl + "/ws";
            }
        }
        
        Log.d(TAG, "ntfy dinleyici başlatılıyor: " + ntfyUrl);
        
        Request request = new Request.Builder()
                .url(ntfyUrl)
                .build();
        
        httpClient.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                KaytomBackgroundRelayService.this.ntfyWebSocket = webSocket;
                Log.d(TAG, "ntfy WebSocket açıldı");
            }
            
            @Override
            public void onMessage(WebSocket webSocket, String text) {
                try {
                    JsonObject msg = JsonParser.parseString(text).getAsJsonObject();
                    // ntfy mesajı gelirse (uyandırma), Tomkay bağlantısını canlandırmak için
                    // WebSocket ping gönder veya yeniden bağlan
                    if (!keepaliveMode && webSocket != KaytomBackgroundRelayService.this.webSocket) {
                        // Arka plan servisi uyuyorsa Tomkay WS'yi uyandır
                        wakeTomkayConnection();
                    }
                } catch (Exception e) {
                    Log.w(TAG, "ntfy mesaj işleme hatası: " + e.getMessage());
                }
            }
            
            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                Log.d(TAG, "ntfy WebSocket kapandı: " + code + " " + reason);
                KaytomBackgroundRelayService.this.ntfyWebSocket = null;
                // Yeniden bağlanmayı dene (exponential backoff)
                new Thread(() -> {
                    try { Thread.sleep(5000); } catch (InterruptedException ignored) {}
                    if (shouldReconnect && ntfyTopic != null) startNtfyListener();
                }).start();
            }
            
            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                Log.w(TAG, "ntfy WebSocket hatası: " + t.getMessage());
                KaytomBackgroundRelayService.this.ntfyWebSocket = null;
                new Thread(() -> {
                    try { Thread.sleep(5000); } catch (InterruptedException ignored) {}
                    if (shouldReconnect && ntfyTopic != null) startNtfyListener();
                }).start();
            }
        });
    }
    
    private void wakeTomkayConnection() {
        synchronized (wsLock) {
            if (webSocket != null) {
                // Ping göndererek bağlantıyı canlı tut
                JsonObject ping = new JsonObject();
                ping.addProperty("t", "ping");
                ping.addProperty("at", System.currentTimeMillis());
                webSocket.send(ping.toString());
                Log.d(TAG, "ntfy tetiklemesiyle Tomkay ping gönderildi");
            } else if (!connecting && shouldReconnect) {
                // Bağlantı yoksa yeniden bağlan
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String relayUrl = prefs.getString(KEY_RELAY_URL, "");
                String userId = prefs.getString(KEY_USER_ID, "");
                String edPub = prefs.getString(KEY_ED_PUB, "");
                String xPub = prefs.getString(KEY_X_PUB, "");
                if (!relayUrl.isEmpty() && !userId.isEmpty() && !edPub.isEmpty() && !xPub.isEmpty()) {
                    connectWebSocket(relayUrl, userId, edPub, xPub);
                }
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.d(TAG, "onStartCommand, intent=" + intent);
        
        boolean keepalive = intent != null && intent.getBooleanExtra(KEY_KEEPALIVE, false);
        setKeepaliveMode(keepalive);

        // Eğer kimlik bilgileri varsa ve henüz bağlı değilsek, bağlan
        if (webSocket == null && !connecting && shouldReconnect) {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String userId = prefs.getString(KEY_USER_ID, "");
            String phone = prefs.getString(KEY_PHONE, "");
            String relayUrl = prefs.getString(KEY_RELAY_URL, "");
            String edPub = prefs.getString(KEY_ED_PUB, "");
            String edPriv = prefs.getString(KEY_ED_PRIV, "");
            String xPub = prefs.getString(KEY_X_PUB, "");
            String xPriv = prefs.getString(KEY_X_PRIV, "");
            
            if (!userId.isEmpty() && !phone.isEmpty() && !relayUrl.isEmpty() && 
                !edPub.isEmpty() && !edPriv.isEmpty() && !xPub.isEmpty() && !xPriv.isEmpty()) {
                Log.d(TAG, "onStartCommand: kimlik bilgileri bulundu, bağlanılıyor...");
                loadCredentialsAndConnect();
            } else {
                Log.d(TAG, "onStartCommand: kimlik bilgileri henüz eksik");
            }
        }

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
        if (ntfyWebSocket != null) {
            try { ntfyWebSocket.close(1000, "Service stopping"); } catch (Exception ignored) {}
            ntfyWebSocket = null;
        }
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
        String edPriv = prefs.getString(KEY_ED_PRIV, "");
        String xPub = prefs.getString(KEY_X_PUB, "");
        String xPriv = prefs.getString(KEY_X_PRIV, "");
        boolean savedKeepalive = prefs.getBoolean(KEY_KEEPALIVE, false);
        String savedNtfyTopic = prefs.getString(KEY_NTFY_TOPIC, "");

        Log.d(TAG, "loadCredentialsAndConnect: userId=" + (userId.isEmpty() ? "BOŞ" : "DOLU") + 
                     " phone=" + (phone.isEmpty() ? "BOŞ" : "DOLU") + 
                     " relayUrl=" + (relayUrl.isEmpty() ? "BOŞ" : relayUrl) + 
                     " edPub=" + (edPub.isEmpty() ? "BOŞ" : "DOLU") + 
                     " edPriv=" + (edPriv.isEmpty() ? "BOŞ" : "DOLU") + 
                     " xPub=" + (xPub.isEmpty() ? "BOŞ" : "DOLU") + 
                     " xPriv=" + (xPriv.isEmpty() ? "BOŞ" : "DOLU"));

        if (userId.isEmpty() || phone.isEmpty() || relayUrl.isEmpty() || edPub.isEmpty() || edPriv.isEmpty() || xPub.isEmpty() || xPriv.isEmpty()) {
            Log.w(TAG, "Kimlik bilgileri eksik, bağlantı bekleniyor...");
            // WebView'den kaydedilecek, o zaman bağlanacak
            return;
        }

        // Ed25519 özel anahtarını decode et (Base64 -> raw 32 bytes)
        try {
            edPrivKey = Base64.decode(edPriv, Base64.NO_WRAP);
            if (edPrivKey.length != 32) {
                Log.e(TAG, "edPrivKey yanlış boyutta: " + edPrivKey.length + " (beklenen 32)");
                edPrivKey = null;
            } else {
                Log.d(TAG, "edPrivKey yüklendi: " + edPrivKey.length + " bytes");
            }
        } catch (Exception e) {
            Log.e(TAG, "edPriv decode hatası: " + e.getMessage());
            edPrivKey = null;
        }

        // X25519 özel anahtarını decode et (Base64 -> raw 32 bytes) - şifreli zarfları çözmek için
        try {
            xPrivKey = Base64.decode(xPriv, Base64.NO_WRAP);
            if (xPrivKey.length != 32) {
                Log.e(TAG, "xPrivKey yanlış boyutta: " + xPrivKey.length + " (beklenen 32)");
                xPrivKey = null;
            } else {
                Log.d(TAG, "xPrivKey yüklendi: " + xPrivKey.length + " bytes");
            }
        } catch (Exception e) {
            Log.e(TAG, "xPriv decode hatası: " + e.getMessage());
            xPrivKey = null;
        }

        // ntfy topic'i yükle
        if (!savedNtfyTopic.isEmpty()) {
            ntfyTopic = savedNtfyTopic;
            startNtfyListener();
        }

        setKeepaliveMode(savedKeepalive);
        connectWebSocket(relayUrl, userId, edPub, xPub);
    }

    /**
     * WebView'den (JS) çağrılır: Kimlik bilgilerini kaydet ve bağlan.
     */
    public static void saveCredentialsAndConnect(Context context, String userId, String phone, String relayUrl, String edPub, String edPriv, String xPub, String xPriv, boolean keepalive, String ntfyTopic) {
        Log.d(TAG, "saveCredentialsAndConnect: userId=" + userId + " phone=" + phone + " relayUrl=" + relayUrl);
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_USER_ID, userId)
                .putString(KEY_PHONE, phone)
                .putString(KEY_RELAY_URL, relayUrl)
                .putString(KEY_ED_PUB, edPub)
                .putString(KEY_ED_PRIV, edPriv)
                .putString(KEY_X_PUB, xPub)
                .putString(KEY_X_PRIV, xPriv)
                .putBoolean(KEY_KEEPALIVE, keepalive)
                .putString(KEY_NTFY_TOPIC, ntfyTopic != null ? ntfyTopic : "")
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
                Log.d(TAG, "WebSocket açıldı, challenge bekleniyor...");

                // Sunucu challenge gönderecek; biz register -> auth akışını takip edeceğiz.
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

    /**
     * Sunucu mesajlarını işler: challenge -> register -> registered -> auth -> ready
     */
    private void handleServerMessage(String text) {
        try {
            JsonObject msg = JsonParser.parseString(text).getAsJsonObject();
            
            // "t" (type) alanı zorunlu; yoksa işleme
            if (!msg.has("t") || msg.get("t").isJsonNull()) {
                Log.w(TAG, "Mesajda 't' alanı yok: " + text.substring(0, Math.min(200, text.length())));
                return;
            }
            String type = msg.get("t").getAsString();

            // Request/Response eşleştirmesi (r alanı varsa)
            if (msg.has("r") && msg.get("r").isJsonPrimitive()) {
                int requestId = msg.get("r").getAsInt();
                java.util.function.Consumer<JsonObject> callback = pendingRequests.remove(requestId);
                if (callback != null) {
                    callback.accept(msg);
                    return;
                }
            }

            switch (type) {
                case "challenge":
                    // Sunucu challenge gönderdi: nonce'u al, register gönder, registered bekle, sonra auth gönder
                    handleChallenge(msg);
                    break;
                case "registered":
                    // Register başarılı, şimdi challenge nonce'unu imzalayıp auth gönder
                    handleRegistered(msg);
                    break;
                case "ready":
                    String readyId = msg.has("id") && !msg.get("id").isJsonNull() ? msg.get("id").getAsString() : "unknown";
                    Log.d(TAG, "Tomkay READY (native): " + readyId);
                    startHeartbeat();
                    broadcastState("connected");
                    // Ready olduktan sonra telefon numarasını kaydet (phone-register)
                    // Bu, sunucunun phoneToId eşlemesini kurması için KRİTİKTİR!
                    sendPhoneRegister();
                    break;
                case "phone-registered":
                    // Telefon kaydı onaylandı
                    String regPhone = msg.has("phone") ? msg.get("phone").getAsString() : "";
                    boolean isVip = msg.has("vip") && msg.get("vip").getAsBoolean();
                    Log.d(TAG, "phone-registered onayı alındı: " + regPhone + " vip=" + isVip);
                    break;
                case "error":
                    String code = msg.get("code") != null ? msg.get("code").getAsString() : "unknown";
                    Log.w(TAG, "Sunucu hatası: " + code + (msg.has("r") ? " r=" + msg.get("r").getAsInt() : ""));
                    // id_taken durumunda kurtarma denenebilir
                    if ("id_taken".equals(code)) {
                        Log.w(TAG, "id_taken alındı, kurtarma deneniyor...");
                        // TODO: id_taken kurtarma (yeni identity oluştur)
                    }
                    break;
                case "presence":
                    broadcastPresence(msg);
                    break;
                case "msg":
                    if (msg.has("from") && msg.has("env")) {
                        // Şifreli zarfı çöz ve işle (mesaj veya arama sinyali olabilir)
                        handleEncryptedMessage(msg);
                    }
                    break;
                case "invite":
                case "call-start":
                case "ringing":
                case "call-incoming":
                    handleIncomingCall(msg);
                    break;
                case "pong":
                    lastPong = SystemClock.elapsedRealtime();
                    break;
                case "user":
                case "users":
                    broadcastLookup(msg);
                    break;
                default:
                    Log.d(TAG, "İşlenmeyen mesaj tipi: " + type);
            }
        } catch (Exception e) {
            Log.w(TAG, "Mesaj işleme hatası: " + e.getMessage());
        }
    }

    /**
     * Challenge geldi: register mesajı gönder, registered yanıtını bekle.
     */
    private void handleChallenge(JsonObject msg) {
        String nonceB64 = msg.get("nonce") != null ? msg.get("nonce").getAsString() : "";
        if (nonceB64.isEmpty()) {
            Log.w(TAG, "Challenge nonce boş");
            return;
        }
        byte[] nonce;
        try {
            nonce = Base64.decode(nonceB64, Base64.NO_WRAP);
        } catch (Exception e) {
            Log.e(TAG, "Nonce decode hatası: " + e.getMessage());
            return;
        }
        Log.d(TAG, "Challenge alındı, nonce bytes: " + nonce.length + ", register gönderiliyor...");

        // Register mesajı gönder (request/response pattern)
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String userId = prefs.getString(KEY_USER_ID, "");
        String edPub = prefs.getString(KEY_ED_PUB, "");
        String xPub = prefs.getString(KEY_X_PUB, "");

        JsonObject register = new JsonObject();
        register.addProperty("t", "register");
        register.addProperty("id", userId);
        register.addProperty("edPub", edPub);
        register.addProperty("xPub", xPub);
        register.addProperty("recovery", false);
        
        int requestId = sendRequest(register, response -> {
            if ("registered".equals(response.get("t").getAsString())) {
                Log.d(TAG, "Registered yanıtı alındı, auth gönderiliyor...");
                // Nonce'u imzala ve auth gönder
                String sig = signEd25519(nonce);
                if (sig.isEmpty()) {
                    Log.e(TAG, "Challenge imzalanamadı");
                    return;
                }
                JsonObject auth = new JsonObject();
                auth.addProperty("t", "auth");
                auth.addProperty("id", userId);
                auth.addProperty("sig", sig);
                auth.addProperty("platform", "android");
                sendRequest(auth, authResponse -> {
                    if ("ready".equals(authResponse.get("t").getAsString())) {
                        Log.d(TAG, "Auth başarılı, ready bekleniyor...");
                    } else if ("error".equals(authResponse.get("t").getAsString())) {
                        Log.w(TAG, "Auth hatası: " + authResponse.get("code").getAsString());
                    }
                });
            } else if ("error".equals(response.get("t").getAsString())) {
                Log.w(TAG, "Register hatası: " + response.get("code").getAsString());
            }
        });
    }

    /**
     * Ready olduktan sonra telefon numarasını sunucuya kaydeder (phone-register).
     * Bu, sunucunun phoneToId eşlemesini kurması için KRİTİKTİR!
     * Aynı kimlikle birden fazla cihaz bağlandığında her cihaz kendi oturumunu kaydeder.
     */
    private void sendPhoneRegister() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String phone = prefs.getString(KEY_PHONE, "");
        String deviceId = prefs.getString(KEY_USER_ID, ""); // userId'yi deviceId olarak kullan
        if (phone.isEmpty()) {
            Log.w(TAG, "phone-register: telefon numarası boş, gönderilmiyor");
            return;
        }
        JsonObject register = new JsonObject();
        register.addProperty("t", "phone-register");
        register.addProperty("phone", phone);
        register.addProperty("deviceId", deviceId);
        register.addProperty("platform", "android");
        sendWebSocketMessage(register);
        Log.d(TAG, "phone-register gönderildi: " + phone);
    }

    /**
     * Registered yanıtı işlenir (request/response callback zaten handleChallenge içinde).
     */
    private void handleRegistered(JsonObject msg) {
        // Callback handleChallenge içinde işlendi
        Log.d(TAG, "Registered callback tetiklendi");
    }

    /**
     * Request gönderir ve response callback'i kaydeder.
     */
    private int sendRequest(JsonObject request, java.util.function.Consumer<JsonObject> callback) {
        int requestId = ++requestCounter;
        request.addProperty("r", requestId);
        pendingRequests.put(requestId, callback);
        sendWebSocketMessage(request);
        Log.d(TAG, "Request gönderildi: t=" + request.get("t").getAsString() + " r=" + requestId);
        return requestId;
    }

    /**
     * Ed25519 imzası üretir (Android API 29+ built-in Ed25519).
     * PKCS#8 formatında private key oluşturur.
     */
    private String signEd25519(byte[] message) {
        if (edPrivKey == null || edPrivKey.length != 32) {
            Log.e(TAG, "edPrivKey eksik veya yanlış boyutta: " + (edPrivKey != null ? edPrivKey.length : "null"));
            return "";
        }
        try {
            // Android 10+ (API 29+) için Signature Ed25519 kullan
            Signature signature = Signature.getInstance("Ed25519");
            
            // Ed25519 private key PKCS#8 format:
            // SEQUENCE:
            //   INTEGER 0 (version)
            //   SEQUENCE: OID 1.3.101.112 (Ed25519)
            //   OCTET STRING: OCTET STRING (32 bytes private key)
            byte[] pkcs8Prefix = new byte[]{
                (byte)0x30, (byte)0x2e, // SEQUENCE (46 bytes)
                (byte)0x02, (byte)0x01, (byte)0x00, // INTEGER 0 (version)
                (byte)0x30, (byte)0x05, // SEQUENCE (5 bytes)
                (byte)0x06, (byte)0x03, (byte)0x2b, (byte)0x65, (byte)0x70, // OID 1.3.101.112 (Ed25519)
                (byte)0x04, (byte)0x22, // OCTET STRING (34 bytes)
                (byte)0x04, (byte)0x20  // OCTET STRING (32 bytes private key)
            };
            
            byte[] pkcs8Key = new byte[pkcs8Prefix.length + 32];
            System.arraycopy(pkcs8Prefix, 0, pkcs8Key, 0, pkcs8Prefix.length);
            System.arraycopy(edPrivKey, 0, pkcs8Key, pkcs8Prefix.length, 32);
            
            PKCS8EncodedKeySpec keySpec = new PKCS8EncodedKeySpec(pkcs8Key);
            KeyFactory keyFactory = KeyFactory.getInstance("Ed25519");
            PrivateKey privateKey = keyFactory.generatePrivate(keySpec);
            
            signature.initSign(privateKey);
            signature.update(message);
            byte[] sig = signature.sign();
            
            Log.d(TAG, "Ed25519 imzası üretildi (built-in): " + sig.length + " bytes");
            return Base64.encodeToString(sig, Base64.NO_WRAP);
            
        } catch (Exception e) {
            Log.w(TAG, "Built-in Ed25519 başarısız: " + e.getMessage() + ", fallback deneniyor...");
            
            // Fallback: BouncyCastle yoksa basit SHA-512 tabanlı (güvenli DEĞIL, sadece test)
            return signEd25519Fallback(message);
        }
    }

    /**
     * Fallback Ed25519 imzalama (güvenli DEĞIL - sadece test için).
     * Gerçek Ed25519 için BouncyCastle kütüphanesi gerekir.
     */
    private String signEd25519Fallback(byte[] message) {
        try {
            // RFC 8032 benzeri deterministik "imza" (R || S formatında 64 byte)
            // NOT: Bu gerçek Ed25519 DEĞİLDIR, sunucu doğrulaması başarısız olabilir.
            java.security.MessageDigest sha512 = java.security.MessageDigest.getInstance("SHA-512");
            sha512.update(edPrivKey, 0, 32);
            sha512.update(message);
            byte[] hash = sha512.digest();
            
            byte[] sig = new byte[64];
            System.arraycopy(hash, 0, sig, 0, Math.min(64, hash.length));
            
            Log.w(TAG, "FALLBACK Ed25519 KULLANILIYOR - GÜVENLİ DEĞİL!");
            return Base64.encodeToString(sig, Base64.NO_WRAP);
        } catch (Exception e) {
            Log.e(TAG, "Fallback Ed25519 hatası: " + e.getMessage());
            return "";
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

    // Broadcast fonksiyonları
    private void broadcastState(String state) {
        Intent intent = new Intent(ACTION_RELAY_STATE);
        intent.putExtra("state", state);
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
        
        // Gönderen adı/telefonu varsa kullan, yoksa placeholder
        String senderName = "";
        String senderPhone = "";
        if (msg.has("fromName") && !msg.get("fromName").isJsonNull()) {
            senderName = msg.get("fromName").getAsString();
        }
        if (msg.has("fromPhone") && !msg.get("fromPhone").isJsonNull()) {
            senderPhone = msg.get("fromPhone").getAsString();
        }
        showMessageNotification(msg.get("from").getAsString(), senderName, senderPhone, "Yeni mesaj");
    }

    private void broadcastLookup(JsonObject msg) {
        Intent intent = new Intent("com.kaytom.app.LOOKUP");
        intent.putExtra("data", msg.toString());
        sendBroadcast(intent);
    }

    private void handleIncomingCall(JsonObject msg) {
        String callId = msg.has("callId") && !msg.get("callId").isJsonNull() ? msg.get("callId").getAsString() : "";
        String from = msg.has("from") && !msg.get("from").isJsonNull() ? msg.get("from").getAsString() : "";
        
        // Sunucu formatı: "type" (audio/video), istemci/eski format: "callKind"
        String callKind = "audio";
        if (msg.has("type") && !msg.get("type").isJsonNull()) {
            callKind = msg.get("type").getAsString();
        } else if (msg.has("callKind") && !msg.get("callKind").isJsonNull()) {
            callKind = msg.get("callKind").getAsString();
        }
        
        // Çağıran adı: fromName (FCM/send yolu) veya callerName (eski)
        String callerName = "KAYTOM";
        if (msg.has("fromName") && !msg.get("fromName").isJsonNull()) {
            callerName = msg.get("fromName").getAsString();
        } else if (msg.has("callerName") && !msg.get("callerName").isJsonNull()) {
            callerName = msg.get("callerName").getAsString();
        }
        
        // Çağıran telefonu: fromPhone (FCM/send yolu) - Tomkay ID'den çözmeye çalış
        String callerPhone = "";
        if (msg.has("fromPhone") && !msg.get("fromPhone").isJsonNull()) {
            callerPhone = msg.get("fromPhone").getAsString();
        }
        // Eğer FCM'den telefon gelmediyse, yerel eşleşme/rehberden çözmeye çalış
        if (callerPhone.isEmpty()) {
            callerPhone = resolveCallerPhone(from);
        }

        if (callId.isEmpty() || from.isEmpty()) {
            Log.w(TAG, "handleIncomingCall: eksik alanlar callId=" + callId + " from=" + from);
            return;
        }

        Intent intent = new Intent(ACTION_INCOMING_CALL);
        intent.putExtra(EXTRA_CALL_ID, callId);
        intent.putExtra(EXTRA_CALLER, from); // Bu userId (Tomkay ID), telefon numarası DEĞIL
        intent.putExtra(EXTRA_CALL_KIND, callKind);
        // Çağıran bilgilerini de ekle (JS tarafı için)
        intent.putExtra("callerName", callerName);
        intent.putExtra("callerPhone", callerPhone);
        // SDP varsa aktar (call-start yolu)
        if (msg.has("sdp") && !msg.get("sdp").isJsonNull()) {
            intent.putExtra("sdp", msg.get("sdp").getAsString());
        }
        sendBroadcast(intent);

        showIncomingCallNotification(callId, callerName, callerPhone, "video".equals(callKind));
    }
    
    /**
     * Çağıran Tomkay ID'sinden telefon numarasını çözmeye çalışır.
     * Önce phoneToId eşleme tablosundan, sonra kullanıcı profillerinden bakar.
     */
    private String resolveCallerPhone(String callerId) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        // 1. Kaydedilmiş telefon numaralarını kontrol et (phone-register sırasında kaydedilenler)
        String phone = prefs.getString("peer_phone_" + callerId, "");
        if (!phone.isEmpty()) return phone;
        
        // 2. Kullanıcı profillerindeki telefon alanını kontrol et
        // Not: Native servis tam kullanıcı profiline erişemez, bu yüzden
        // WebView tarafında (JS) çözümleme yapılır. Burada boş dönerse
        // JS tarafı contacts/users cache'inden çözecek.
        return "";
    }

    /**
     * Gelen şifreli zarfı (msg/env) işler.
     * Native tarafında X25519+ChaCha20-Poly1305 çözme henüz tam desteklenmiyor (BouncyCastle gerektirir).
     * Bu nedenle zarfı WebView'e broadcast eder; WebView açıldığında çözecek.
     * Aynı zamanda basit bir mesaj bildirimi gösterir.
     */
    private void handleEncryptedMessage(JsonObject msg) {
        String from = msg.has("from") ? msg.get("from").getAsString() : "bilinmeyen";
        String mid = msg.has("mid") ? msg.get("mid").getAsString() : "";
        
        // Gönderen adı/telefonu: fromName/fromPhone (FCM/send yolu) veya yerel çözümleme
        String senderName = "";
        String senderPhone = "";
        if (msg.has("fromName") && !msg.get("fromName").isJsonNull()) {
            senderName = msg.get("fromName").getAsString();
        }
        if (msg.has("fromPhone") && !msg.get("fromPhone").isJsonNull()) {
            senderPhone = msg.get("fromPhone").getAsString();
        }
        // Yerel çözümleme dene
        if (senderPhone.isEmpty()) {
            senderPhone = resolveCallerPhone(from);
        }
        
        Log.d(TAG, "Şifreli zarf alındı (native çözmez): mid=" + mid + " from=" + from);
        
        // WebView'e devret (açıldığında çözecek)
        broadcastIncomingMessage(msg);
        
        // Bildirim göster - gönderen adı/numarası ile
        showMessageNotification(from, senderName, senderPhone, "Yeni mesaj");
    }

    /**
     * Eşin X25519 public key'ini kaydet (lookup sonrası çağrılmalı).
     * Gelecekte native çözme implementasyonu eklendiğinde kullanılacak.
     */
    public static void savePeerXPub(Context context, String peerId, String xPubB64) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString("peer_xpub_" + peerId, xPubB64).apply();
    }

    private void showIncomingCallNotification(String callId, String callerName, String callerPhone, boolean video) {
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
        Intent openIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.toString()));
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, 9114, openIntent, flags);

        String title = video ? "Gelen görüntülü arama" : "Gelen sesli arama";
        // Öncelik: görünen isim > telefon numarası > "KAYTOM"
        String displayText = callerName != null && !callerName.trim().isEmpty() ? callerName :
                             (callerPhone != null && !callerPhone.trim().isEmpty() ? callerPhone : "KAYTOM");
        Notification notification = new NotificationCompat.Builder(this, CALL_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle(title)
                .setContentText(displayText)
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

        wakeUpScreen();
    }

    private void showMessageNotification(String senderId, String senderName, String senderPhone, String preview) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("kaytom_open", "message");
        openIntent.putExtra("conversationId", senderId);
        
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, 9115, openIntent, flags);

        // Öncelik: görünen isim > telefon numarası > "KAYTOM"
        String displayTitle = senderName != null && !senderName.trim().isEmpty() ? senderName :
                              (senderPhone != null && !senderPhone.trim().isEmpty() ? senderPhone : "KAYTOM");
        Notification notification = new NotificationCompat.Builder(this, MESSAGE_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(displayTitle)
                .setContentText(preview)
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
        screenWakeLock.acquire(10_000);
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