package com.kaytom.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

/**
 * Firebase Cloud Messaging köprüsü. google-services.json olmadan derleme
 * çalışır; bu durumda isAvailable() yanlış döner ve JS FCM akışını atlar.
 */
@CapacitorPlugin(name = "KaytomPush")
public class KaytomPushPlugin extends Plugin {
    private static final String TAG = "KAYTOM_PUSH";
    private static final String PREF = "kaytom_push";
    private static final String KEY_PENDING = "pending";
    private static final String KEY_TOKEN = "token";
    private static KaytomPushPlugin active;

    @Override
    public void load() {
        super.load();
        active = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (active == this) active = null;
        super.handleOnDestroy();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    static boolean available(Context context) {
        int id = context.getResources().getIdentifier("google_app_id", "string", context.getPackageName());
        if (id == 0) return false;
        String value;
        try {
            value = context.getString(id);
        } catch (Exception ignored) {
            return false;
        }
        return value != null && !value.trim().isEmpty();
    }

    private static JSObject toJS(JSONObject payload) {
        JSObject result = new JSObject();
        if (payload == null) return result;
        payload.keys().forEachRemaining(key -> {
            try {
                result.put(key, payload.get(key));
            } catch (Exception ignored) {
                // okunamayan alan atlanir
            }
        });
        return result;
    }

    static void storePending(Context context, JSONObject payload) {
        prefs(context).edit().putString(KEY_PENDING, payload.toString()).apply();
        if (active != null) active.notifyListeners("pushEvent", toJS(payload), false);
    }

    static void storeToken(Context context, String token) {
        if (token != null && !token.isEmpty()) {
            prefs(context).edit().putString(KEY_TOKEN, token).apply();
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        try {
            result.put("available", available(getContext()));
        } catch (Exception error) {
            call.reject("push_status_failed");
            return;
        }
        call.resolve(result);
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        if (!available(getContext())) {
            call.resolve(new JSObject());
            return;
        }
        FirebaseMessaging.getInstance().getToken()
                .addOnCompleteListener(task -> {
                    JSObject result = new JSObject();
                    if (task.isSuccessful() && task.getResult() != null) {
                        String token = task.getResult();
                        storeToken(getContext(), token);
                        try {
                            result.put("token", token);
                        } catch (Exception ignored) {
                            // token yine de native depoda saklandı
                        }
                    }
                    call.resolve(result);
                })
                .addOnFailureListener(error -> {
                    Log.w(TAG, "FCM token alinamadi", error);
                    call.reject("fcm_token_unavailable");
                });
    }

    @PluginMethod
    public void consumePending(PluginCall call) {
        SharedPreferences shared = prefs(getContext());
        String raw = shared.getString(KEY_PENDING, null);
        shared.edit().remove(KEY_PENDING).apply();
        if (raw == null || raw.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        try {
            call.resolve(toJS(new JSONObject(raw)));
        } catch (Exception error) {
            Log.w(TAG, "Bekleyen push okunamadi", error);
            call.resolve(new JSObject());
        }
    }
}
