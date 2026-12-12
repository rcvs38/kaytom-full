package com.kaytom.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * KAYTOM ilk açılış izin sihirbazı.
 *
 * Kilit ekranında/ekran kapalıyken gelen aramayı engelleyen kritik sistem ve pil
 * izinlerini öncelik sırasıyla sorar ve kullanıcı "Devam Et" dediğinde doğrudan
 * ilgili sistem ekranını açar:
 *
 *  1. Bildirim izni          (Android 13+ / POST_NOTIFICATIONS)
 *  2. Pil optimizasyonu      (isIgnoringBatteryOptimizations -> Kısıtlanmamış)
 *  3. Tam ekran bildirim     (Android 14+ / canUseFullScreenIntent)
 *  4. Diğer uygulamaların üzerinde görünme (canDrawOverlays)
 *  5. Üreticiye özel arka plan koruması    (Samsung / Xiaomi / Huawei / OPPO / vivo)
 *
 * Her izin bir oturumda en fazla bir kez sorulur; tüm kritik izinler verildikten
 * sonra bir daha rahatsız etmez. Eksik kritik izin varsa yalnızca o uyarılır.
 */
public class KaytomPermissionWizard {
    private static final String TAG = "KAYTOM_WIZARD";
    private static final String PREFS = "kaytom_permission_wizard";
    private static final String KEY_AUTOSTART_OFFERED = "autostart_offered_v1";

    private final Activity activity;
    private final ActivityResultLauncher<String> notificationLauncher;
    /** Bu oturumda zaten sorulan adımlar: aynı izin tekrar tekrar sorulmaz. */
    private final Set<String> promptedThisSession = new HashSet<>();
    private boolean dialogShowing = false;
    private AlertDialog currentDialog;

    public KaytomPermissionWizard(Activity activity, ActivityResultLauncher<String> notificationLauncher) {
        this.activity = activity;
        this.notificationLauncher = notificationLauncher;
    }

    /* ------------------------------------------------------------- izin kontrolleri */

    public static boolean needsNotification(Context context) {
        return Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED;
    }

    public static boolean needsBattery(Context context) {
        if (Build.VERSION.SDK_INT < 23) return false;
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return pm != null && !pm.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    public static boolean needsFullScreen(Context context) {
        if (Build.VERSION.SDK_INT < 34) return false;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && !nm.canUseFullScreenIntent();
    }

    public static boolean needsOverlay(Context context) {
        if (Build.VERSION.SDK_INT < 23) return false;
        return !Settings.canDrawOverlays(context);
    }

    private boolean allCriticalGranted() {
        return !needsNotification(activity)
                && !needsBattery(activity)
                && !needsFullScreen(activity)
                && !needsOverlay(activity);
    }

    /** Package-private: sihirbaz şu anda bir dialog gösteriyor mu? (MainActivity fallback'i için). */
    boolean isShowing() {
        return dialogShowing;
    }

    /** Package-private: sihirbaz tüm kritik izinleri tamamladı mı? (fallback tetiklenmesin diye). */
    boolean isComplete() {
        return allCriticalGranted();
    }

    private enum Step { NOTIFICATION, BATTERY, BATTERY_OEM, FULL_SCREEN, OVERLAY }

    /** MainActivity.onResume'den çağrılır; açık diyalog yoksa sıradaki eksik izni sorar. */
    public void onActivityResumed() {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        if (dialogShowing) return;
        // Gelen arama (FULL_SCREEN_INTENT) bu aktiviteyi açtıysa arama UI'ına karışma.
        Intent intent = activity.getIntent();
        if (intent != null && intent.getBooleanExtra("kaytom_call", false)) return;

        Step next = nextMissingStep();
        if (next != null) {
            showDialogFor(next);
            return;
        }
        // Kritik izinlerin tamamı verilmişse üreticiye özel korumayı bir kez öner.
        maybeOfferAutoStart();
    }

    private Step nextMissingStep() {
        if (needsNotification(activity) && !promptedThisSession.contains("NOTIFICATION")) return Step.NOTIFICATION;
        if (needsBattery(activity) && !promptedThisSession.contains("BATTERY")) return Step.BATTERY;
        // OEM pil kısıtlama rehberliği: standart "Pil optimizasyonu" izni verildiyse bile
        // Xiaomi/Samsung/Huawei vb. cihazlarda "Kısıtlama yok" / "Arka plan koruması" ayarı
        // ayrı bir ekrandan yapılır. Bu adım kritik izinler tamamlanmadan bir kez gösterilir.
        if (needsBattery(activity) && !promptedThisSession.contains("BATTERY_OEM")) return Step.BATTERY_OEM;
        if (needsFullScreen(activity) && !promptedThisSession.contains("FULL_SCREEN")) return Step.FULL_SCREEN;
        if (needsOverlay(activity) && !promptedThisSession.contains("OVERLAY")) return Step.OVERLAY;
        return null;
    }

    private void showDialogFor(Step step) {
        promptedThisSession.add(step.name());
        String title;
        String message;
        switch (step) {
            case NOTIFICATION:
                title = "Bildirim İzni";
                message = "KAYTOM'un gelen arama ve mesaj bildirimlerini gösterebilmesi için bildirim izni gerekiyor. Devam etmek için 'İzin Ver'e dokunun.";
                break;
            case BATTERY:
                title = "Pil Optimizasyonu";
                message = "Aramaların ekran kapalıyken de çalışabilmesi için KAYTOM'un pil optimizasyonundan muaf tutulması gerekiyor. Açılan ekranda 'Kısıtlama yok' / 'Unrestricted' seçeneğini seçin.";
                break;
            case BATTERY_OEM:
                title = "Arka Plan Pil Ayarı (Üretici Özel)";
                message = "Cihaz üreticiniz (" + manufacturerName() + ") arka planda çalışan uygulamaları kısıtlayabilir. Kilit ekranında arama gelsin diye KAYTOM için 'Kısıtlama yok' / 'Arka plan koruması açık' ayarını etkinleştirin. Devam Et ile ilgili ayar ekranı açılacak.";
                break;
            case FULL_SCREEN:
                title = "Tam Ekran Bildirim İzni";
                message = "Kilit ekranında arama ekranının tam ekran açılabilmesi için KAYTOM'un tam ekran bildirim kullanmasına izin verin.";
                break;
            default:
                title = "Üstte Görünme İzni";
                message = "Gelen aramanın diğer uygulamaların ve kilit ekranının üzerinde gösterilebilmesi için KAYTOM'a 'üstte görünme' izni verin.";
                break;
        }
        dialogShowing = true;
        currentDialog = new AlertDialog.Builder(activity, R.style.AppTheme_WizardDialog)
                .setTitle(title)
                .setMessage(message)
                .setCancelable(false)
                .setPositiveButton("Devam Et", (dialog, which) -> {
                    dialog.dismiss();
                    dialogShowing = false;
                    openSystemScreen(step);
                })
                .setNegativeButton("Şimdi Değil", (dialog, which) -> {
                    dialog.dismiss();
                    dialogShowing = false;
                })
                .show();
    }

    private void openSystemScreen(Step step) {
        try {
            switch (step) {
                case NOTIFICATION:
                    if (Build.VERSION.SDK_INT >= 33 && notificationLauncher != null) {
                        notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
                    }
                    break;
                case BATTERY:
                    Intent battery = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    battery.setData(Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(battery);
                    break;
                case BATTERY_OEM:
                    // Üreticiye özel pil/arka plan ayar ekranını aç (güvenli try/catch fallback ile)
                    openBatteryOptimizationSettings(activity);
                    break;
                case FULL_SCREEN:
                    if (Build.VERSION.SDK_INT >= 34) {
                        Intent fs = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                        fs.setData(Uri.parse("package:" + activity.getPackageName()));
                        activity.startActivity(fs);
                    }
                    break;
                case OVERLAY:
                    Intent overlay = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                    overlay.setData(Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(overlay);
                    break;
            }
        } catch (Exception e) {
            Log.w(TAG, "Sistem ekranı açılamadı: " + step, e);
        }
    }

    /**
     * Üreticiye özel pil optimizasyonu / arka plan kısıtlama ayar ekranını açar.
     * Mevcut `kaytom_call_channel` ve `USE_FULL_SCREEN_INTENT` akışını bozmaz.
     * Güvenli try/catch fallback ile uygulama detay ayarlarına (Pil bölümü) düşer.
     */
    private static void openBatteryOptimizationSettings(Activity activity) {
        if (activity == null) return;
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(Locale.ROOT);
        String pkg = activity.getPackageName();
        try {
            if (manufacturer.contains("samsung")) {
                // Samsung Cihaz Bakımı -> Pil -> Arka plan kullanım sınırları
                if (startComponent(activity, "com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")) return;
                if (startComponent(activity, "com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity")) return;
            } else if (manufacturer.contains("xiaomi") || manufacturer.contains("redmi") || manufacturer.contains("poco")) {
                // MIUI Güvenlik Merkezi -> İzinler -> Otomatik başlatma / Pil tasarrufu
                Intent miui = new Intent("miui.intent.action.APP_PERM_EDITOR");
                miui.setPackage("com.miui.securitycenter");
                miui.putExtra("extra_pkgname", pkg);
                miui.putExtra("extra_uid", activity.getApplicationInfo().uid);
                if (start(activity, miui)) return;
                if (startComponent(activity, "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")) return;
            } else if (manufacturer.contains("huawei") || manufacturer.contains("honor")) {
                // Huawei Telefon Yöneticisi -> Başlangıç yönetimi
                if (startComponent(activity, "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")) return;
            } else if (manufacturer.contains("oppo") || manufacturer.contains("realme")) {
                // OPPO/Realme Güvenlik Merkezi -> Başlangıç yönetimi
                if (startComponent(activity, "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")) return;
                if (startComponent(activity, "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")) return;
            } else if (manufacturer.contains("vivo") || manufacturer.contains("iqoo")) {
                // Vivo/IQOO İzin Yöneticisi -> Arka plan başlatma
                if (startComponent(activity, "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")) return;
                if (startComponent(activity, "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManagerActivity")) return;
            }
            // Fallback: Uygulama detay ayarları -> Pil (API 26+)
            Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            details.setData(Uri.parse("package:" + pkg));
            activity.startActivity(details);
        } catch (Exception e) {
            Log.w(TAG, "OEM pil ayar ekranı açılamadı, uygulama detaylarına düşülüyor", e);
            try {
                Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                details.setData(Uri.parse("package:" + activity.getPackageName()));
                activity.startActivity(details);
            } catch (Exception ex) {
                Log.w(TAG, "Uygulama detay ayarları da açılamadı", ex);
            }
        }
    }

    /** Bildirim izni sonucu geldiğinde sihirbaza devam et (sıradaki eksik izin). */
    public void onNotificationResult(boolean granted) {
        dialogShowing = false;
        onActivityResumed();
    }

    /* ------------------------------------------------- üreticiye özel arka plan koruması */

    private void maybeOfferAutoStart() {
        if (!allCriticalGranted()) return;
        SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.getBoolean(KEY_AUTOSTART_OFFERED, false)) return;
        prefs.edit().putBoolean(KEY_AUTOSTART_OFFERED, true).apply();

        dialogShowing = true;
        currentDialog = new AlertDialog.Builder(activity, R.style.AppTheme_WizardDialog)
                .setTitle("Arka Plan Koruması")
                .setMessage("Cihaz üreticiniz (" + manufacturerName()
                        + ") arka planda çalışan uygulamaları kapatarak gelen aramaları engelleyebilir. "
                        + "Arka plan korumasını açmak ister misiniz?")
                .setCancelable(false)
                .setPositiveButton("Aç", (dialog, which) -> {
                    dialog.dismiss();
                    dialogShowing = false;
                    openAutoStartSettings(activity);
                })
                .setNegativeButton("Şimdi Değil", (dialog, which) -> {
                    dialog.dismiss();
                    dialogShowing = false;
                })
                .show();
    }

    public static String manufacturerName() {
        String m = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(Locale.ROOT);
        if (m.contains("samsung")) return "Samsung";
        if (m.contains("xiaomi")) return "Xiaomi";
        if (m.contains("redmi")) return "Redmi";
        if (m.contains("poco")) return "POCO";
        if (m.contains("huawei")) return "Huawei";
        if (m.contains("honor")) return "Honor";
        if (m.contains("oppo")) return "OPPO";
        if (m.contains("realme")) return "realme";
        if (m.contains("vivo")) return "vivo";
        return "Android";
    }

    /**
     * Üreticiye özel arka plan / derin uyku koruma ekranını açar. Her üretici için
     * bilinen ekran try-catch ile denenir; cihazda yoksa uygulama detay ayarlarına
     * düşülür ve kullanıcıya "Pil -> Kısıtlanmamış" gibi net bir uyarı gösterilir.
     */
    public static void openAutoStartSettings(Activity activity) {
        if (activity == null) return;
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(Locale.ROOT);
        String pkg = activity.getPackageName();
        try {
            if (manufacturer.contains("samsung")) {
                // Samsung Cihaz Bakımı (Device Care) -> Pil arka plan sınırları
                if (startComponent(activity, "com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")) return;
                if (startComponent(activity, "com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity")) return;
                openAppDetails(activity);
                Toast.makeText(activity, "Pil > Kısıtlanmamış seçeneğini seçin", Toast.LENGTH_LONG).show();
                return;
            }
            if (manufacturer.contains("xiaomi") || manufacturer.contains("redmi") || manufacturer.contains("poco")) {
                // MIUI Otomatik Başlatma editörü
                Intent miui = new Intent("miui.intent.action.APP_PERM_EDITOR");
                miui.setPackage("com.miui.securitycenter");
                miui.putExtra("extra_pkgname", pkg);
                miui.putExtra("extra_uid", activity.getApplicationInfo().uid);
                if (start(activity, miui)) return;
                if (startComponent(activity, "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")) return;
                openAppDetails(activity);
                return;
            }
            if (manufacturer.contains("huawei") || manufacturer.contains("honor")) {
                if (startComponent(activity, "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")) return;
                openAppDetails(activity);
                return;
            }
            if (manufacturer.contains("oppo") || manufacturer.contains("realme")) {
                if (startComponent(activity, "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")) return;
                if (startComponent(activity, "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")) return;
                openAppDetails(activity);
                return;
            }
            if (manufacturer.contains("vivo")) {
                if (startComponent(activity, "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")) return;
                if (startComponent(activity, "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManagerActivity")) return;
                openAppDetails(activity);
                return;
            }
            openAppDetails(activity);
        } catch (Exception e) {
            Log.w(TAG, "Otomatik başlatma ekranı açılamadı", e);
            openAppDetails(activity);
        }
    }

    private static boolean start(Activity activity, Intent intent) {
        try {
            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean startComponent(Activity activity, String pkg, String cls) {
        try {
            Intent intent = new Intent();
            intent.setComponent(new ComponentName(pkg, cls));
            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static void openAppDetails(Activity activity) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + activity.getPackageName()));
            activity.startActivity(intent);
        } catch (Exception ignored) {
            // uygulama detayları bile açılamadıysa sessizce geç
        }
    }

    public void dismissDialog() {
        if (currentDialog != null && currentDialog.isShowing()) currentDialog.dismiss();
        currentDialog = null;
        dialogShowing = false;
    }
}
