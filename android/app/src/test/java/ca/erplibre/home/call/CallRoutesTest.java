package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.telecom.CallAudioState;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class CallRoutesTest {

    private static final int EARPIECE = CallAudioState.ROUTE_EARPIECE;
    private static final int BLUETOOTH = CallAudioState.ROUTE_BLUETOOTH;
    private static final int WIRED = CallAudioState.ROUTE_WIRED_HEADSET;
    private static final int SPEAKER = CallAudioState.ROUTE_SPEAKER;

    @Test
    public void listsEarpieceSpeakerAndBluetoothInThatOrder() {
        List<CallRoutes.Route> routes = CallRoutes.fromMask(
            EARPIECE | SPEAKER | BLUETOOTH, Collections.singletonList("Casque A"));
        assertEquals(3, routes.size());
        assertRoute(routes.get(0), "earpiece", "earpiece", "");
        assertRoute(routes.get(1), "speaker", "speaker", "");
        assertRoute(routes.get(2), "bt:0", "bluetooth", "Casque A");
    }

    @Test
    public void putsTheWiredHeadsetBeforeTheSpeaker() {
        List<CallRoutes.Route> routes = CallRoutes.fromMask(WIRED | SPEAKER, Collections.<String>emptyList());
        assertEquals(2, routes.size());
        assertRoute(routes.get(0), "wired", "wired", "");
        assertRoute(routes.get(1), "speaker", "speaker", "");
    }

    @Test
    public void givesEachBluetoothDeviceItsOwnRoute() {
        List<CallRoutes.Route> routes = CallRoutes.fromMask(
            SPEAKER | BLUETOOTH, Arrays.asList("Casque A", "Bluetooth"));
        assertEquals(3, routes.size());
        assertRoute(routes.get(1), "bt:0", "bluetooth", "Casque A");
        assertRoute(routes.get(2), "bt:1", "bluetooth", "Bluetooth");
    }

    @Test
    public void aBluetoothRouteWithoutDevicesIsOneUnnamedRoute() {
        List<CallRoutes.Route> routes = CallRoutes.fromMask(BLUETOOTH, null);
        assertEquals(1, routes.size());
        assertRoute(routes.get(0), "bt:0", "bluetooth", "Bluetooth");
    }

    @Test
    public void devicesWithoutTheBluetoothRouteAreLeftOut() {
        List<CallRoutes.Route> routes = CallRoutes.fromMask(EARPIECE, Collections.singletonList("Casque A"));
        assertEquals(1, routes.size());
        assertRoute(routes.get(0), "earpiece", "earpiece", "");
    }

    @Test
    public void anEmptyMaskHasNoRoute() {
        assertTrue(CallRoutes.fromMask(0, Collections.singletonList("Casque A")).isEmpty());
    }

    @Test
    public void jsonCarriesIdKindAndName() throws Exception {
        JSONArray json = CallRoutes.toJson(CallRoutes.fromMask(
            EARPIECE | SPEAKER | BLUETOOTH, Collections.singletonList("Casque A")));
        assertEquals(3, json.length());
        JSONObject bt = json.getJSONObject(2);
        assertEquals(3, bt.length());
        assertEquals("bt:0", bt.getString("id"));
        assertEquals("bluetooth", bt.getString("kind"));
        assertEquals("Casque A", bt.getString("name"));
        assertEquals("earpiece", json.getJSONObject(0).getString("kind"));
    }

    private static void assertRoute(CallRoutes.Route r, String id, String kind, String name) {
        assertEquals(id, r.id);
        assertEquals(kind, r.kind);
        assertEquals(name, r.name);
    }
}
