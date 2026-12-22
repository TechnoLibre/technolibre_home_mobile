package ca.erplibre.home.call;

import android.telecom.CallAudioState;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The audio routes of a call as the app lists them, from Telecom's route
 * mask (CallAudioState, API 26 to 33; API 34 has its own CallEndpoint
 * list). Order: earpiece, wired headset, speaker, then one route per
 * Bluetooth device. Ids are "earpiece", "wired", "speaker" and "bt:<index>"
 * in the device list given; only Bluetooth routes carry a name, the app
 * labels the others by kind.
 */
public final class CallRoutes {

    /** The name of a Bluetooth device that cannot be read (BLUETOOTH_CONNECT refused, or no device list). */
    public static final String UNNAMED_BLUETOOTH = "Bluetooth";

    private CallRoutes() {}

    /** One route: its id, its kind (earpiece, speaker, wired, bluetooth) and a name ("" but for Bluetooth). */
    public static final class Route {
        public final String id;
        public final String kind;
        public final String name;

        public Route(String id, String kind, String name) {
            this.id = id;
            this.kind = kind;
            this.name = name;
        }
    }

    /**
     * The routes of routeMask. bluetoothNames gives one entry per connected
     * device, in Telecom's order; on API 31 to 33 a device name needs
     * BLUETOOTH_CONNECT, so the caller passes UNNAMED_BLUETOOTH for each
     * device it cannot name. The Bluetooth bit with no device (null or
     * empty list, as on API 26 and 27) is one unnamed route "bt:0"; devices
     * without the Bluetooth bit are left out.
     */
    public static List<Route> fromMask(int routeMask, List<String> bluetoothNames) {
        List<Route> out = new ArrayList<>();
        if ((routeMask & CallAudioState.ROUTE_EARPIECE) != 0) out.add(new Route("earpiece", "earpiece", ""));
        if ((routeMask & CallAudioState.ROUTE_WIRED_HEADSET) != 0) out.add(new Route("wired", "wired", ""));
        if ((routeMask & CallAudioState.ROUTE_SPEAKER) != 0) out.add(new Route("speaker", "speaker", ""));
        if ((routeMask & CallAudioState.ROUTE_BLUETOOTH) != 0) {
            List<String> names = bluetoothNames == null || bluetoothNames.isEmpty()
                ? Collections.singletonList(UNNAMED_BLUETOOTH)
                : bluetoothNames;
            for (int i = 0; i < names.size(); i++) {
                String name = names.get(i);
                out.add(new Route("bt:" + i, "bluetooth", name == null || name.isEmpty() ? UNNAMED_BLUETOOTH : name));
            }
        }
        return out;
    }

    /** The routes as the JSON array of the "endpoints" event: objects with id, kind and name. */
    public static JSONArray toJson(List<Route> routes) {
        JSONArray out = new JSONArray();
        for (Route r : routes) {
            JSONObject o = new JSONObject();
            try {
                o.put("id", r.id);
                o.put("kind", r.kind);
                o.put("name", r.name);
            } catch (JSONException e) {
                // put throws only for a null key or a non-finite number.
                throw new IllegalStateException(e);
            }
            out.put(o);
        }
        return out;
    }
}
