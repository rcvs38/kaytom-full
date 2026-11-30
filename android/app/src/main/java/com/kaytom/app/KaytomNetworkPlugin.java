package com.kaytom.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.Inet4Address;
import java.net.InetAddress;

/**
 * Aktif ağ bilgisini döndürür ve Wi-Fi/mobil veri geçişlerini WebView'e
 * `networkChanged` event'i olarak bildirir. Böylece MQTT soketi eski ağda
 * takılıp kalmaz; sinyal katmanı yeni ağ üzerinden hemen yeniden bağlanır.
 */
@CapacitorPlugin(name = "KaytomNetwork")
public class KaytomNetworkPlugin extends Plugin {
    private static final String TAG = "KAYTOM_NETWORK";
    private static final String EVENT = "networkChanged";

    private ConnectivityManager.NetworkCallback networkCallback;
    private boolean callbackRegistered;
    private String lastSignature = "";

    @Override
    public void load() {
        super.load();
        registerNetworkCallback();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterNetworkCallback();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getWifi(PluginCall call) {
        // Bazı cihazlarda load() erken çağrılabilir; yine de callback'i garanti et.
        registerNetworkCallback();
        call.resolve(wifiInfo(null));
    }

    private ConnectivityManager manager() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    private void registerNetworkCallback() {
        if (callbackRegistered) return;
        try {
            ConnectivityManager connectivityManager = manager();
            if (connectivityManager == null) return;

            NetworkRequest request = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                    .build();

            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    emit("available", network);
                }

                @Override
                public void onLost(Network network) {
                    emit("lost", network);
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                    emit("changed", network);
                }
            };

            connectivityManager.registerNetworkCallback(request, networkCallback);
            callbackRegistered = true;
            Log.d(TAG, "NetworkCallback registered");
        } catch (Exception ex) {
            Log.w(TAG, "NetworkCallback registration failed: " + ex.getMessage());
        }
    }

    private void unregisterNetworkCallback() {
        try {
            if (networkCallback != null) {
                ConnectivityManager connectivityManager = manager();
                if (connectivityManager != null) connectivityManager.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
            // Activity zaten kapanıyor olabilir.
        }
        networkCallback = null;
        callbackRegistered = false;
    }

    private void emit(String event, Network network) {
        if (!"lost".equals(event)) {
            ConnectivityManager connectivityManager = manager();
            Network active = connectivityManager == null ? null : connectivityManager.getActiveNetwork();
            if (network == null || active == null || !network.equals(active)) return;
            NetworkCapabilities capabilities =
                    connectivityManager == null ? null : connectivityManager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                return;
            }
        }

        JSObject data = wifiInfo(network);
        data.put("event", event);
        // Android onCapabilitiesChanged'i periyodik olarak (25-30 sn) aynı
        // ağ için tekrar çağırır. IP, gateway, subnet ve taşıma tipi
        // değişmediyse olay üretme; aksi halde MQTT soketi gereksiz yere
        // sıfırlanır. "lost" her zaman iletilir ve imzayı temizler.
        String signature = data.optString("transport", "unknown")
                + "|" + data.optString("ip", "")
                + "|" + data.optString("gateway", "")
                + "|" + data.optString("subnet", "");
        if ("lost".equals(event)) {
            lastSignature = "";
        } else {
            if (signature.equals(lastSignature)) return;
            lastSignature = signature;
        }
        Log.d(TAG, "networkChanged " + event + " transport=" + data.optString("transport", "unknown")
                + " ip=" + data.optString("ip", "")
                + " gateway=" + data.optString("gateway", ""));
        // OlaylarJS dinleyicisi baglanana kadar birikmesin; MQTT zaten kendi
        // kuyrugunu yonetiyor.
        notifyListeners(EVENT, data, false);
    }

    private String transportOf(Network network) {
        try {
            ConnectivityManager connectivityManager = manager();
            if (connectivityManager == null) return "unknown";
            Network target = network != null ? network : connectivityManager.getActiveNetwork();
            if (target == null) return "unknown";
            NetworkCapabilities capabilities = connectivityManager.getNetworkCapabilities(target);
            if (capabilities == null) return "unknown";
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "cellular";
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
        } catch (Exception ignored) {
            // Ağ bilgisi yoksa "unknown" döner.
        }
        return "unknown";
    }

    private JSObject wifiInfo(Network network) {
        String ip = "";
        String gateway = "";
        String subnet = "";
        try {
            ConnectivityManager connectivityManager = manager();
            if (connectivityManager != null) {
                Network target = network != null ? network : connectivityManager.getActiveNetwork();
                LinkProperties properties = target != null ? connectivityManager.getLinkProperties(target) : null;
                if (properties != null) {
                    for (LinkAddress address : properties.getLinkAddresses()) {
                        InetAddress candidate = address.getAddress();
                        if (candidate instanceof Inet4Address && !candidate.isLoopbackAddress()) {
                            ip = candidate.getHostAddress();
                            break;
                        }
                    }
                    for (RouteInfo route : properties.getRoutes()) {
                        InetAddress candidate = route.getGateway();
                        if (candidate instanceof Inet4Address
                                && !candidate.isLoopbackAddress()
                                && !"0.0.0.0".equals(candidate.getHostAddress())) {
                            gateway = candidate.getHostAddress();
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Ağ bilgisi yoksa JS tarafı klasik röle adresine düşer.
        }
        if (!ip.isEmpty()) subnet = ip.substring(0, ip.lastIndexOf('.') + 1);

        JSObject result = new JSObject();
        result.put("ip", ip);
        result.put("gateway", gateway);
        result.put("subnet", subnet);
        result.put("transport", transportOf(network));
        return result;
    }
}
