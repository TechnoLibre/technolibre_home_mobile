package ca.erplibre.home.card;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.net.wifi.WifiNetworkSuggestion;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

/**
 * Actions offered on a card's content once read: adding a Wi-Fi network and
 * opening a link. Neither needs a manifest permission.
 *
 * JavaScript surface:
 *   addWifi({ ssid, security, password, hidden }) → { outcome }
 *       "saved" / "exists" / "failed" from the system's add-network screen,
 *       "cancelled" when the user dismisses it, "settings" when the Wi-Fi
 *       settings open instead
 *   openUrl({ url })  rejects "bad_scheme" outside http, https, mailto and
 *       tel (UrlPolicy), "no_app" when no app opens the link
 *
 * addWifi on API 30+, for security wpa, sae or open, starts
 * Settings.ACTION_WIFI_ADD_NETWORKS with one WifiNetworkSuggestion; the
 * system asks the user and saves the network as if typed in its settings,
 * and WifiRequest.outcome reads its answer. Below API 30, for wep or an
 * unknown security, or when no activity takes that intent, it opens the
 * Wi-Fi panel (API 29+) or the Wi-Fi settings and resolves "settings"; the
 * page copies the password itself, inside the user's tap.
 *
 * The add-network intent carries the password, so it is addressed to the
 * package of a system activity that takes it (MATCH_SYSTEM_ONLY): an app
 * declaring the same action never receives it. Without such an activity
 * addWifi takes the settings fallback. The manifest's <queries> entry for
 * the action makes that activity visible to the lookup on API 30+.
 *
 * WifiNetworkSuggestion.Builder throws IllegalArgumentException for values
 * it does not take, such as an empty or too long WPA passphrase or an SSID
 * over 32 bytes; addWifi resolves "failed" then instead of rejecting.
 *
 * The API 30 types appear only inside method bodies run after an SDK_INT
 * check: Capacitor's getDeclaredMethods on the plugin class resolves every
 * member signature at registration, on every API level (PluginApiLevelTest).
 * Neither the SSID nor the password is logged.
 */
@CapacitorPlugin(name = "CardActions")
public class CardActionsPlugin extends Plugin {

    @PluginMethod
    public void addWifi(PluginCall call) {
        String ssid = call.getString("ssid");
        String password = call.getString("password", "");
        boolean hidden = Boolean.TRUE.equals(call.getBoolean("hidden", false));
        try {
            WifiRequest.checkSsid(ssid);
        } catch (IllegalArgumentException e) {
            resolveOutcome(call, "failed");
            return;
        }
        WifiRequest.Passphrase kind;
        try {
            kind = WifiRequest.passphraseFor(call.getString("security"));
        } catch (IllegalArgumentException e) {
            openWifiSettings(call);
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            openWifiSettings(call);
            return;
        }
        Intent add;
        try {
            add = addNetworkIntent(ssid, kind, password, hidden);
        } catch (IllegalArgumentException e) {
            resolveOutcome(call, "failed");
            return;
        }
        String handler = systemHandler(add);
        if (handler == null) {
            openWifiSettings(call);
            return;
        }
        add.setPackage(handler);
        try {
            startActivityForResult(call, add, "wifiAdded");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            openWifiSettings(call);
        }
    }

    /**
     * Settings.ACTION_WIFI_ADD_NETWORKS carrying one suggestion for the
     * network. Called on API 30+ only. Throws IllegalArgumentException when
     * the builder refuses a value.
     */
    @RequiresApi(Build.VERSION_CODES.R)
    private static Intent addNetworkIntent(
            String ssid, WifiRequest.Passphrase kind, String password, boolean hidden) {
        WifiNetworkSuggestion.Builder builder = new WifiNetworkSuggestion.Builder()
            .setSsid(ssid)
            .setIsHiddenSsid(hidden);
        if (kind == WifiRequest.Passphrase.WPA2) builder.setWpa2Passphrase(password);
        else if (kind == WifiRequest.Passphrase.WPA3) builder.setWpa3Passphrase(password);
        ArrayList<WifiNetworkSuggestion> list = new ArrayList<>();
        list.add(builder.build());
        Intent add = new Intent(Settings.ACTION_WIFI_ADD_NETWORKS);
        add.putParcelableArrayListExtra(Settings.EXTRA_WIFI_NETWORK_LIST, list);
        return add;
    }

    /** The package of the first system activity that takes intent, null when none does. */
    private String systemHandler(Intent intent) {
        List<ResolveInfo> found = getContext().getPackageManager().queryIntentActivities(
            intent, PackageManager.MATCH_SYSTEM_ONLY | PackageManager.MATCH_DEFAULT_ONLY);
        for (ResolveInfo info : found) {
            if (info.activityInfo != null) return info.activityInfo.packageName;
        }
        return null;
    }

    /**
     * Resolves the outcome of the add-network screen, then releases the call
     * Capacitor saved for it. A result list of another type than Integer
     * throws a ClassCastException on reading, which gives "failed": Capacitor
     * swallows an exception of the callback and the promise never settles.
     */
    @ActivityCallback
    private void wifiAdded(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String outcome;
        try {
            Intent data = result.getData();
            ArrayList<Integer> codes = data == null
                ? null
                : data.getIntegerArrayListExtra(Settings.EXTRA_WIFI_NETWORK_RESULT_LIST);
            outcome = WifiRequest.outcome(result.getResultCode(), codes);
        } catch (RuntimeException e) {
            outcome = "failed";
        }
        resolveOutcome(call, outcome);
        getBridge().releaseCall(call);
    }

    /**
     * Opens the Wi-Fi panel (API 29+), or the Wi-Fi settings when no
     * activity takes it, and resolves "settings"; "failed" when neither opens.
     */
    private void openWifiSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            resolveOutcome(call, "failed");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                activity.startActivity(new Intent(Settings.Panel.ACTION_WIFI));
                resolveOutcome(call, "settings");
                return;
            } catch (ActivityNotFoundException e) {
                // Falls through to the full Wi-Fi settings
            }
        }
        try {
            activity.startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
            resolveOutcome(call, "settings");
        } catch (ActivityNotFoundException e) {
            resolveOutcome(call, "failed");
        }
    }

    private static void resolveOutcome(PluginCall call, String outcome) {
        JSObject ret = new JSObject();
        ret.put("outcome", outcome);
        call.resolve(ret);
    }

    /**
     * Hands url to the app that opens it (ACTION_VIEW, CATEGORY_BROWSABLE, in
     * its own task) once UrlPolicy allows its scheme. The scheme is
     * lower-cased first (normalizeScheme): intent filters match it case
     * sensitively, so an HTTP: or TEL: link would find no app.
     */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (!UrlPolicy.allowed(url)) {
            call.reject("bad_scheme", "bad_scheme");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url).normalizeScheme());
        view.addCategory(Intent.CATEGORY_BROWSABLE);
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no_app", "no_app");
        }
    }
}
