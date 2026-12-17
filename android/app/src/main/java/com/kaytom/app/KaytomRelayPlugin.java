package com.kaytom.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Android cihazda da Electron ile aynı HTTP sinyal rölesini açar.
 * Böylece aynı Wi-Fi'deki iki telefon, internet/MQTT olmadan da
 * invite / ringing / SDP / ICE paketlerini değiştirebilir.
 */
@CapacitorPlugin(name = "KaytomRelay")
public class KaytomRelayPlugin extends Plugin {
    private static final String TAG = "KAYTOM_RELAY";
    private static final int PORT = 47832;
    private static final String TOKEN = new SecureRandomToken().toString();

    private final Map<String, Peer> peers = new ConcurrentHashMap<>();
    private final Map<String, List<JSONObject>> signals = new ConcurrentHashMap<>();
    private ServerSocket server;
    private Thread acceptThread;
    private ScheduledExecutorService cleanup;

    private static final class SecureRandomToken {
        private final String value = UUID.randomUUID().toString().replace("-", "")
                + UUID.randomUUID().toString().replace("-", "");

        @Override
        public String toString() {
            return value;
        }
    }

    private static final class Peer {
        final String id;
        final String name;
        final String phone;
        long seen;

        Peer(String id, String name, String phone) {
            this.id = id;
            this.name = name;
            this.phone = phone;
            this.seen = System.currentTimeMillis();
        }
    }

    private static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body;
        }

        static Response json(int status, JSONObject body) {
            return new Response(status, body.toString());
        }
    }

    @Override
    public void load() {
        super.load();
        // Otomatik başlatma kaldırıldı - yalnızca açıkça start() çağrıldığında başlar
    }

    @Override
    protected void handleOnDestroy() {
        stopServer();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void start(PluginCall call) {
        startServer();
        call.resolve(info());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopServer();
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        call.resolve(info());
    }

    @PluginMethod
    public void saveBackgroundCredentials(PluginCall call) {
        String userId = call.getString("userId");
        String phone = call.getString("phone");
        String relayUrl = call.getString("relayUrl");
        String edPub = call.getString("edPub");
        String edPriv = call.getString("edPriv");
        String xPub = call.getString("xPub");
        String xPriv = call.getString("xPriv");
        Boolean keepalive = call.getBoolean("keepalive", false);
        String ntfyTopic = call.getString("ntfyTopic");
        Log.d(TAG, "saveBackgroundCredentials called: userId=" + userId + " phone=" + phone + " relayUrl=" + relayUrl);
        if (userId == null || phone == null || relayUrl == null || edPub == null || edPriv == null || xPub == null || xPriv == null) {
            Log.w(TAG, "saveBackgroundCredentials: Missing required parameters");
            call.reject("Missing required parameters");
            return;
        }
        KaytomBackgroundRelayService.saveCredentialsAndConnect(getContext(), userId, phone, relayUrl, edPub, edPriv, xPub, xPriv, keepalive, ntfyTopic);
        call.resolve();
    }

    private JSObject info() {
        List<String> urls = lanUrls("");
        JSObject result = new JSObject();
        result.put("url", urls.isEmpty() ? "" : urls.get(0));
        result.put("urls", new JSONArray(urls));
        result.put("port", PORT);
        return result;
    }

    private synchronized void startServer() {
        if (server != null && !server.isClosed()) return;
        try {
            ServerSocket socket = new ServerSocket();
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress("0.0.0.0", PORT));
            server = socket;
            final ServerSocket running = socket;
            acceptThread = new Thread(() -> {
                while (!running.isClosed()) {
                    try {
                        Socket client = running.accept();
                        handleClient(client);
                    } catch (IOException error) {
                        if (running.isClosed()) break;
                        Log.w(TAG, "accept failed: " + error.getMessage());
                    }
                }
            }, "kaytom-relay");
            acceptThread.setDaemon(true);
            acceptThread.start();

            cleanup = Executors.newSingleThreadScheduledExecutor();
            cleanup.scheduleAtFixedRate(this::prune, 30, 30, TimeUnit.SECONDS);
            Log.d(TAG, "relay ready on " + PORT);
        } catch (Exception error) {
            Log.w(TAG, "relay start failed: " + error.getMessage());
        }
    }

    private synchronized void stopServer() {
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
            // Already closed.
        }
        server = null;
        acceptThread = null;
        if (cleanup != null) cleanup.shutdownNow();
        cleanup = null;
    }

    private void prune() {
        long cutoff = System.currentTimeMillis() - 90_000;
        peers.forEach((id, peer) -> {
            if (peer.seen < cutoff) {
                peers.remove(id);
                signals.remove(id);
            }
        });
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(8000);
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(client.getInputStream(), StandardCharsets.ISO_8859_1));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String target = parts[1];

            int contentLength = 0;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon < 1) continue;
                String key = line.substring(0, colon).trim().toLowerCase();
                String value = line.substring(colon + 1).trim();
                if ("content-length".equals(key)) {
                    try {
                        contentLength = Integer.parseInt(value);
                    } catch (NumberFormatException ignored) {
                        contentLength = 0;
                    }
                }
            }
            byte[] bodyBytes = new byte[Math.max(0, Math.min(contentLength, 500_000))];
            for (int index = 0; index < bodyBytes.length; index += 1) {
                int character = reader.read();
                if (character < 0) break;
                bodyBytes[index] = (byte) character;
            }
            String rawBody = new String(bodyBytes, StandardCharsets.UTF_8);

            int split = target.indexOf('?');
            String path = split >= 0 ? target.substring(0, split) : target;
            Map<String, String> query = query(split >= 0 ? target.substring(split + 1) : "");
            Response response = route(method, path, query, rawBody.toString(),
                    client.getInetAddress().getHostAddress());
            write(client, response);
        } catch (Exception error) {
            Log.w(TAG, "request failed: " + error.getMessage());
        } finally {
            try {
                client.close();
            } catch (IOException ignored) {
                // Socket already closed.
            }
        }
    }

    private Response route(String method, String path, Map<String, String> query,
                           String rawBody, String remoteAddress) {
        try {
            if ("OPTIONS".equals(method)) return new Response(204, "");

            if ("GET".equals(method) && "/discover".equals(path)) {
                List<String> urls = lanUrls(remoteAddress);
                JSONObject body = new JSONObject();
                body.put("url", urls.isEmpty() ? "" : urls.get(0));
                body.put("urls", new JSONArray(urls));
                return Response.json(200, body);
            }

            if (!TOKEN.toString().equals(query.get("token"))) {
                return error(401, "unauthorized");
            }

            if ("POST".equals(method) && "/join".equals(path)) {
                JSONObject body = new JSONObject(rawBody.isEmpty() ? "{}" : rawBody);
                String id = body.optString("id", "");
                if (id.isEmpty()) return error(400, "id_required");
                peers.put(id, new Peer(id, body.optString("name", ""), body.optString("phone", "")));
                signals.putIfAbsent(id, Collections.synchronizedList(new ArrayList<>()));
                return Response.json(200, new JSONObject().put("peers", publicPeers()));
            }

            if ("GET".equals(method) && "/poll".equals(path)) {
                String id = query.get("id");
                Peer peer = id == null ? null : peers.get(id);
                if (peer == null) return error(404, "not_joined");
                peer.seen = System.currentTimeMillis();
                List<JSONObject> queued = signals.get(id);
                JSONArray pending = new JSONArray();
                if (queued != null) {
                    synchronized (queued) {
                        for (JSONObject row : queued) pending.put(row);
                        queued.clear();
                    }
                }
                return Response.json(200, new JSONObject()
                        .put("peers", publicPeers())
                        .put("signals", pending));
            }

            if ("POST".equals(method) && "/signal".equals(path)) {
                JSONObject body = new JSONObject(rawBody.isEmpty() ? "{}" : rawBody);
                String to = body.optString("to", "");
                String from = body.optString("from", "");
                if (to.isEmpty() || from.isEmpty()) return error(400, "invalid");
                String phoneKey = phoneKey(body.optString("phone", ""));
                Set<String> recipients = new LinkedHashSet<>();
                recipients.add(to);
                if (!phoneKey.isEmpty()) {
                    peers.forEach((id, peer) -> {
                        if (phoneKey(peer.phone).equals(phoneKey)) recipients.add(id);
                    });
                }
                JSONObject row = body.optJSONObject("row");
                JSONObject delivered = new JSONObject()
                        .put("from", from)
                        .put("row", row == null ? new JSONObject() : row);
                for (String id : recipients) {
                    List<JSONObject> queue = signals.computeIfAbsent(id,
                            ignored -> Collections.synchronizedList(new ArrayList<>()));
                    synchronized (queue) {
                        queue.add(delivered);
                        while (queue.size() > 200) queue.remove(0);
                    }
                }
                return Response.json(200, new JSONObject().put("ok", true));
            }

            return error(404, "not_found");
        } catch (Exception error) {
            Log.w(TAG, "route failed: " + error.getMessage());
            return error(500, "relay_error");
        }
    }

    private Response error(int status, String message) {
        try {
            return Response.json(status, new JSONObject().put("error", message));
        } catch (Exception ignored) {
            return new Response(status, "{}");
        }
    }

    private JSONArray publicPeers() {
        JSONArray result = new JSONArray();
        for (Peer peer : peers.values()) {
            try {
                result.put(new JSONObject()
                        .put("id", peer.id)
                        .put("name", peer.name)
                        .put("phone", peer.phone));
            } catch (Exception error) {
                Log.w(TAG, "peer serialization failed: " + error.getMessage());
            }
        }
        return result;
    }

    private String phoneKey(String value) {
        String digits = String.valueOf(value == null ? "" : value).replaceAll("\\D", "");
        if (digits.startsWith("00")) digits = digits.substring(2);
        return digits.length() >= 7 ? digits : "";
    }

    private Map<String, String> query(String raw) {
        Map<String, String> result = new HashMap<>();
        if (raw == null || raw.isEmpty()) return result;
        for (String pair : raw.split("&")) {
            int separator = pair.indexOf('=');
            String key = separator >= 0 ? pair.substring(0, separator) : pair;
            String value = separator >= 0 ? pair.substring(separator + 1) : "";
            try {
                result.put(URLDecoder.decode(key, "UTF-8"), URLDecoder.decode(value, "UTF-8"));
            } catch (Exception ignored) {
                result.put(key, value);
            }
        }
        return result;
    }

    private void write(Socket client, Response response) throws IOException {
        String reason = response.status == 200 ? "OK"
                : response.status == 204 ? "No Content"
                : response.status == 400 ? "Bad Request"
                : response.status == 401 ? "Unauthorized"
                : response.status == 404 ? "Not Found" : "Internal Server Error";
        byte[] payload = response.body.getBytes(StandardCharsets.UTF_8);
        OutputStream out = client.getOutputStream();
        out.write(("HTTP/1.1 " + response.status + " " + reason + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Methods: GET,POST,OPTIONS\r\n"
                + "Access-Control-Allow-Headers: Content-Type\r\n"
                + "Content-Length: " + payload.length + "\r\n"
                + "Connection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        out.write(payload);
        out.flush();
    }

    private List<String> lanUrls(String remoteAddress) {
        Set<String> addresses = new LinkedHashSet<>();
        try {
            ConnectivityManager manager = (ConnectivityManager) getContext()
                    .getSystemService(Context.CONNECTIVITY_SERVICE);
            Network active = manager == null ? null : manager.getActiveNetwork();
            LinkProperties properties = manager == null || active == null
                    ? null : manager.getLinkProperties(active);
            if (properties != null) {
                for (LinkAddress address : properties.getLinkAddresses()) {
                    InetAddress candidate = address.getAddress();
                    if (candidate instanceof Inet4Address && usable(candidate)) {
                        addresses.add(candidate.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
            // Fallback to interface enumeration below.
        }
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface item = interfaces.nextElement();
                if (item.isLoopback() || !item.isUp()) continue;
                Enumeration<InetAddress> candidates = item.getInetAddresses();
                while (candidates.hasMoreElements()) {
                    InetAddress candidate = candidates.nextElement();
                    if (candidate instanceof Inet4Address && usable(candidate)) {
                        addresses.add(candidate.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
            // No interface information available.
        }

        List<String> ordered = new ArrayList<>(addresses);
        String remotePrefix = remoteAddress == null ? "" : remoteAddress.replace("/::ffff:", "");
        int dot = remotePrefix.lastIndexOf('.');
        if (dot > 0) {
            String prefix = remotePrefix.substring(0, dot + 1);
            ordered.sort(Comparator.comparingInt((String ip) -> ip.startsWith(prefix) ? 0 : 1)
                    .thenComparing(ip -> ip));
        } else {
            Collections.sort(ordered);
        }
        List<String> urls = new ArrayList<>();
        for (String address : ordered) {
            urls.add("http://" + address + ":" + PORT + "/?token=" + TOKEN);
        }
        if (urls.isEmpty()) urls.add("http://127.0.0.1:" + PORT + "/?token=" + TOKEN);
        return urls;
    }

    private boolean usable(InetAddress address) {
        return !address.isLoopbackAddress()
                && !address.isLinkLocalAddress()
                && !address.isAnyLocalAddress();
    }
}
