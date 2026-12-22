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
 * mask (CallAudioState, API 26 to 33) or from its CallEndpoint types (API
 * 34+). Order: earpiece, wired headset, speaker, then one route per
 * Bluetooth device. Ids are "earpiece", "wired", "speaker" and "bt:<index>"
 * in the device list given; only Bluetooth routes carry a name, the app
 * labels the others by kind.
 */
public final class CallRoutes {

    // The values of CallEndpoint.TYPE_* (API 34), copied so that the class
    // runs on a plain JVM and below API 34.
    static final int ENDPOINT_EARPIECE = 1;
    static final int ENDPOINT_BLUETOOTH = 2;
    static final int ENDPOINT_WIRED_HEADSET = 3;
    static final int ENDPOINT_SPEAKER = 4;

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

    /**
     * The route id of each CallEndpoint type, in Telecom's order: the ids of
     * fromMask, "bt:<n>" numbering the Bluetooth endpoints in that order;
     * null for a type the app does not list (streaming, unknown).
     */
    public static String[] endpointIds(int[] types) {
        String[] out = new String[types.length];
        int bluetooth = 0;
        for (int i = 0; i < types.length; i++) {
            switch (types[i]) {
                case ENDPOINT_EARPIECE: out[i] = "earpiece"; break;
                case ENDPOINT_WIRED_HEADSET: out[i] = "wired"; break;
                case ENDPOINT_SPEAKER: out[i] = "speaker"; break;
                case ENDPOINT_BLUETOOTH: out[i] = "bt:" + bluetooth++; break;
                default: out[i] = null; break;
            }
        }
        return out;
    }

    /**
     * The routes of Telecom's CallEndpoint list, given as its types and
     * names in the same order, sorted as fromMask sorts them; a Bluetooth
     * endpoint without a name is UNNAMED_BLUETOOTH.
     */
    public static List<Route> fromEndpoints(int[] types, List<String> names) {
        String[] ids = endpointIds(types);
        List<Route> out = new ArrayList<>();
        for (String kind : new String[] {"earpiece", "wired", "speaker"}) {
            for (String id : ids) if (kind.equals(id)) out.add(new Route(id, kind, ""));
        }
        for (int i = 0; i < ids.length; i++) {
            if (ids[i] == null || !ids[i].startsWith("bt:")) continue;
            String name = names == null || i >= names.size() ? null : names.get(i);
            out.add(new Route(ids[i], "bluetooth", name == null || name.isEmpty() ? UNNAMED_BLUETOOTH : name));
        }
        return out;
    }

    /** The CallAudioState route of an id; 0 for an unknown id. */
    public static int routeOfId(String id) {
        if (id == null) return 0;
        switch (id) {
            case "earpiece": return CallAudioState.ROUTE_EARPIECE;
            case "wired": return CallAudioState.ROUTE_WIRED_HEADSET;
            case "speaker": return CallAudioState.ROUTE_SPEAKER;
            default: return bluetoothIndex(id) >= 0 ? CallAudioState.ROUTE_BLUETOOTH : 0;
        }
    }

    /** n for the id "bt:n", -1 for any other id. */
    public static int bluetoothIndex(String id) {
        if (id == null || !id.startsWith("bt:")) return -1;
        try {
            int n = Integer.parseInt(id.substring(3));
            return n >= 0 ? n : -1;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /**
     * The id of a CallAudioState route; Bluetooth is "bt:<btIndex>", "bt:0"
     * when the active device is unknown (btIndex < 0). null for no route.
     */
    public static String idOfRoute(int route, int btIndex) {
        switch (route) {
            case CallAudioState.ROUTE_EARPIECE: return "earpiece";
            case CallAudioState.ROUTE_WIRED_HEADSET: return "wired";
            case CallAudioState.ROUTE_SPEAKER: return "speaker";
            case CallAudioState.ROUTE_BLUETOOTH: return "bt:" + Math.max(btIndex, 0);
            default: return null;
        }
    }

    /**
     * Whether choosing the route endpointId asks for BLUETOOTH_CONNECT
     * first: a Bluetooth route, from Android 12 (sdk 31), when the app has
     * never asked for it. The route is requested whatever the answer. On
     * sdk 31 to 33 the permission names the device, a refusal only leaves
     * it unnamed; from sdk 34 Telecom names its endpoints itself, and the
     * question only grants the permission ahead.
     */
    public static boolean asksBluetooth(int sdk, String endpointId, boolean neverAsked) {
        return sdk >= 31 && neverAsked && bluetoothIndex(endpointId) >= 0;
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
