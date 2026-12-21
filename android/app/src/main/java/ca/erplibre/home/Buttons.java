package ca.erplibre.home;

import android.content.Context;
import android.hardware.input.InputManager;
import android.os.Build;
import android.view.InputDevice;
import android.view.KeyCharacterMap;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

/**
 * The buttons of the phone, for the Boutons card of Options › Ressources
 * › Boutons et vibreur.
 *
 * read returns {@code {keys, devices}}. keys holds each key of
 * {@link HardwareMath#BUTTON_KEYS} with whether some input device of the
 * phone has it (KeyCharacterMap.deviceHasKeys: a key counts when a
 * device's key layout maps it to a code the device reports), or null for
 * all of them when Android does not answer. devices lists the input
 * devices InputManager knows, the virtual keyboard left out: id, name,
 * keyboard type, sources, the button keys it has (InputDevice.hasKeys)
 * and, from API 29, whether it is plugged rather than built in (null
 * below). A device whose reading throws is left out alone.
 */
final class Buttons {

    private Buttons() {}

    /** The reading as the bridge's ButtonsResult. */
    static JSObject read(Context ctx) {
        int[] codes = HardwareMath.buttonKeyCodes();
        boolean[] has = null;
        try {
            has = KeyCharacterMap.deviceHasKeys(codes);
        } catch (RuntimeException e) {
            // Unanswered: every key reads null
        }
        JSObject keys = new JSObject();
        for (int i = 0; i < codes.length; i++) {
            String name = (String) HardwareMath.BUTTON_KEYS[i][0];
            DeviceStatsPlugin.putOrNull(keys, name, has == null || i >= has.length ? null : has[i]);
        }
        JSObject ret = new JSObject();
        ret.put("keys", keys);
        ret.put("devices", devices(ctx, codes));
        return ret;
    }

    private static JSArray devices(Context ctx, int[] codes) {
        JSArray out = new JSArray();
        InputManager im = (InputManager) ctx.getSystemService(Context.INPUT_SERVICE);
        int[] ids;
        try {
            ids = im != null ? im.getInputDeviceIds() : InputDevice.getDeviceIds();
        } catch (RuntimeException e) {
            return out;
        }
        for (int id : ids) {
            try {
                InputDevice d = im != null ? im.getInputDevice(id) : InputDevice.getDevice(id);
                if (d == null || d.isVirtual()) continue;
                out.put(device(d, codes));
            } catch (RuntimeException e) {
                // This device only is left out
            }
        }
        return out;
    }

    private static JSObject device(InputDevice d, int[] codes) {
        JSObject o = new JSObject();
        o.put("id", d.getId());
        o.put("name", d.getName() == null ? "" : d.getName());
        DeviceStatsPlugin.putOrNull(o, "keyboardType", HardwareMath.keyboardType(d.getKeyboardType()));
        o.put("sources", new JSArray(HardwareMath.inputSources(d.getSources())));
        o.put("keys", new JSArray(HardwareMath.buttonKeys(d.hasKeys(codes))));
        Boolean external = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? d.isExternal() : null;
        DeviceStatsPlugin.putOrNull(o, "external", external);
        return o;
    }
}
