package ca.erplibre.home;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * The USB port of the phone, for the Port USB section of Options ›
 * Ressources.
 *
 * read returns {@code {plugged, status, currentUa, currentAverageUa,
 * currentScaled, currentAverageScaled, voltageMv, adb, developerOptions,
 * data, hostSupported, accessorySupported, devices, accessories}}:
 * <ul>
 *   <li>plugged, status and voltageMv come from the sticky
 *   ACTION_BATTERY_CHANGED ({@code unknown} and null without it);
 *   currentUa is BATTERY_PROPERTY_CURRENT_NOW and currentAverageUa
 *   BATTERY_PROPERTY_CURRENT_AVERAGE, averaged by the phone over its own
 *   window; each is null when the phone does not measure it, a value in
 *   mA brought to µA ({@link HardwareMath#currentUa});</li>
 *   <li>currentScaled and currentAverageScaled say whether that mA rule
 *   was applied to their current ({@link HardwareMath#currentScaled}),
 *   null when their read failed;</li>
 *   <li>adb and developerOptions are Settings.Global ADB_ENABLED and
 *   DEVELOPMENT_SETTINGS_ENABLED, null when unreadable;</li>
 *   <li>data is {@code {link, hostConnected, functions}} from the sticky
 *   {@code android.hardware.usb.action.USB_STATE}, which Android sends to
 *   the system but does not document for apps: null when the phone keeps
 *   none;</li>
 *   <li>devices lists the USB devices plugged in while the phone is the
 *   host (OTG) and accessories the accessories driving it, null without a
 *   UsbManager. A device carries its id, product and maker names, vendor
 *   and product ids in hex and its classes; an accessory its maker,
 *   model, description and version. No serial number is read.</li>
 * </ul>
 * Every part is read alone: one that throws leaves its fields null and the
 * others stand. No permission is needed.
 */
final class UsbPort {

    /** The sticky broadcast UsbDeviceManager sends at each change of the USB data link. */
    static final String ACTION_USB_STATE = "android.hardware.usb.action.USB_STATE";

    private UsbPort() {}

    /** The reading as the bridge's UsbPortInfo. */
    static JSObject read(Context ctx) {
        JSObject ret = new JSObject();
        power(ctx, ret);
        debugging(ctx.getContentResolver(), ret);
        DeviceStatsPlugin.putOrNull(ret, "data", data(ctx));
        PackageManager pm = ctx.getPackageManager();
        DeviceStatsPlugin.putOrNull(ret, "hostSupported", feature(pm, PackageManager.FEATURE_USB_HOST));
        DeviceStatsPlugin.putOrNull(ret, "accessorySupported", feature(pm, PackageManager.FEATURE_USB_ACCESSORY));
        UsbManager usb = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
        DeviceStatsPlugin.putOrNull(ret, "devices", usb == null ? null : devices(usb));
        DeviceStatsPlugin.putOrNull(ret, "accessories", usb == null ? null : accessories(usb));
        return ret;
    }

    /** The power source, the charge status, the voltage and the current. */
    private static void power(Context ctx, JSObject ret) {
        String plugged = "unknown";
        String status = "unknown";
        Integer voltage = null;
        Integer current = null;
        Boolean currentScaled = null;
        Integer averageUa = null;
        Boolean averageScaled = null;
        try {
            Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (b != null) {
                plugged = DeviceSensorsMath.pluggedLabel(b.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1));
                status = HardwareMath.batteryStatus(b.getIntExtra(BatteryManager.EXTRA_STATUS, -1));
                voltage = DeviceSensorsMath.millivolts(b.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0));
            }
        } catch (RuntimeException e) {
            // The battery fields stay unknown
        }
        try {
            BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
            if (bm != null) {
                int now = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW);
                current = HardwareMath.currentUa(now, status);
                currentScaled = HardwareMath.currentScaled(now, status);
                int average = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE);
                averageUa = HardwareMath.currentUa(average, status);
                averageScaled = HardwareMath.currentScaled(average, status);
            }
        } catch (RuntimeException e) {
            // A current not read yet stays null, with its flag
        }
        ret.put("plugged", plugged);
        ret.put("status", status);
        DeviceStatsPlugin.putOrNull(ret, "currentUa", current);
        DeviceStatsPlugin.putOrNull(ret, "currentAverageUa", averageUa);
        DeviceStatsPlugin.putOrNull(ret, "currentScaled", currentScaled);
        DeviceStatsPlugin.putOrNull(ret, "currentAverageScaled", averageScaled);
        DeviceStatsPlugin.putOrNull(ret, "voltageMv", voltage);
    }

    private static void debugging(ContentResolver cr, JSObject ret) {
        DeviceStatsPlugin.putOrNull(ret, "adb", globalFlag(cr, Settings.Global.ADB_ENABLED));
        DeviceStatsPlugin.putOrNull(ret, "developerOptions",
            globalFlag(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED));
    }

    /** A Settings.Global 0/1 setting as a boolean; null when absent or unreadable. */
    private static Boolean globalFlag(ContentResolver cr, String name) {
        try {
            int v = Settings.Global.getInt(cr, name, -1);
            return v < 0 ? null : v != 0;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The sticky USB_STATE. From API 33 the read names the receiver not
     * exported, the flag Android 14 asks of an app that targets it; the
     * system's broadcasts still reach such a receiver.
     */
    private static JSObject data(Context ctx) {
        Intent s;
        try {
            IntentFilter filter = new IntentFilter(ACTION_USB_STATE);
            s = Build.VERSION.SDK_INT >= 33
                ? ctx.registerReceiver(null, filter, Context.RECEIVER_NOT_EXPORTED)
                : ctx.registerReceiver(null, filter);
        } catch (RuntimeException e) {
            return null;
        }
        if (s == null) return null;
        JSObject o = new JSObject();
        o.put("link", HardwareMath.usbLink(
            s.getBooleanExtra("connected", false), s.getBooleanExtra("configured", false)));
        DeviceStatsPlugin.putOrNull(o, "hostConnected",
            s.hasExtra("host_connected") ? Boolean.valueOf(s.getBooleanExtra("host_connected", false)) : null);
        o.put("functions", new JSArray(HardwareMath.usbFunctions(f -> s.getBooleanExtra(f, false))));
        return o;
    }

    private static Boolean feature(PackageManager pm, String name) {
        try {
            return pm == null ? null : pm.hasSystemFeature(name);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The devices plugged into the phone, by id; one whose reading throws is left out alone. */
    private static JSArray devices(UsbManager usb) {
        JSArray out = new JSArray();
        Collection<UsbDevice> list;
        try {
            list = usb.getDeviceList().values();
        } catch (RuntimeException e) {
            return out;
        }
        List<UsbDevice> sorted = new ArrayList<>(list);
        sorted.sort((a, b) -> Integer.compare(a.getDeviceId(), b.getDeviceId()));
        for (UsbDevice d : sorted) {
            try {
                out.put(device(d));
            } catch (RuntimeException e) {
                // This device only is left out
            }
        }
        return out;
    }

    private static JSObject device(UsbDevice d) {
        int[] interfaces = new int[d.getInterfaceCount()];
        for (int i = 0; i < interfaces.length; i++) interfaces[i] = d.getInterface(i).getInterfaceClass();
        JSObject o = new JSObject();
        o.put("id", d.getDeviceId());
        DeviceStatsPlugin.putOrNull(o, "product", HardwareMath.knownOrNull(d.getProductName()));
        DeviceStatsPlugin.putOrNull(o, "manufacturer", HardwareMath.knownOrNull(d.getManufacturerName()));
        o.put("vendorId", HardwareMath.usbId(d.getVendorId()));
        o.put("productId", HardwareMath.usbId(d.getProductId()));
        o.put("classes", new JSArray(HardwareMath.usbClasses(d.getDeviceClass(), interfaces)));
        return o;
    }

    private static JSArray accessories(UsbManager usb) {
        JSArray out = new JSArray();
        UsbAccessory[] list;
        try {
            list = usb.getAccessoryList();
        } catch (RuntimeException e) {
            return out;
        }
        if (list == null) return out;
        for (UsbAccessory a : list) {
            if (a == null) continue;
            JSObject o = new JSObject();
            DeviceStatsPlugin.putOrNull(o, "manufacturer", HardwareMath.knownOrNull(a.getManufacturer()));
            DeviceStatsPlugin.putOrNull(o, "model", HardwareMath.knownOrNull(a.getModel()));
            DeviceStatsPlugin.putOrNull(o, "description", HardwareMath.knownOrNull(a.getDescription()));
            DeviceStatsPlugin.putOrNull(o, "version", HardwareMath.knownOrNull(a.getVersion()));
            out.put(o);
        }
        return out;
    }
}
