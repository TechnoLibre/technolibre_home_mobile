package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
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
    public void endpointConstantsAreTelecoms() {
        assertEquals(android.telecom.CallEndpoint.TYPE_EARPIECE, CallRoutes.ENDPOINT_EARPIECE);
        assertEquals(android.telecom.CallEndpoint.TYPE_BLUETOOTH, CallRoutes.ENDPOINT_BLUETOOTH);
        assertEquals(android.telecom.CallEndpoint.TYPE_WIRED_HEADSET, CallRoutes.ENDPOINT_WIRED_HEADSET);
        assertEquals(android.telecom.CallEndpoint.TYPE_SPEAKER, CallRoutes.ENDPOINT_SPEAKER);
    }

    @Test
    public void endpointsGetTheIdsOfTheRouteMask() {
        int[] types = {CallRoutes.ENDPOINT_SPEAKER, CallRoutes.ENDPOINT_BLUETOOTH, 5,
            CallRoutes.ENDPOINT_EARPIECE, CallRoutes.ENDPOINT_BLUETOOTH, CallRoutes.ENDPOINT_WIRED_HEADSET};
        assertEquals(Arrays.asList("speaker", "bt:0", null, "earpiece", "bt:1", "wired"),
            Arrays.asList(CallRoutes.endpointIds(types)));
        List<CallRoutes.Route> routes = CallRoutes.fromEndpoints(types,
            Arrays.asList("Haut-parleur", "Casque A", "Diffusion", "Écouteur", "", "Filaire"));
        assertEquals(5, routes.size());
        assertRoute(routes.get(0), "earpiece", "earpiece", "");
        assertRoute(routes.get(1), "wired", "wired", "");
        assertRoute(routes.get(2), "speaker", "speaker", "");
        assertRoute(routes.get(3), "bt:0", "bluetooth", "Casque A");
        assertRoute(routes.get(4), "bt:1", "bluetooth", CallRoutes.UNNAMED_BLUETOOTH);
    }

    @Test
    public void anIdNamesItsRouteAndBack() {
        assertEquals(EARPIECE, CallRoutes.routeOfId("earpiece"));
        assertEquals(WIRED, CallRoutes.routeOfId("wired"));
        assertEquals(SPEAKER, CallRoutes.routeOfId("speaker"));
        assertEquals(BLUETOOTH, CallRoutes.routeOfId("bt:2"));
        assertEquals(0, CallRoutes.routeOfId("bt:x"));
        assertEquals(0, CallRoutes.routeOfId("streaming"));
        assertEquals(0, CallRoutes.routeOfId(null));
        assertEquals(-1, CallRoutes.bluetoothIndex("speaker"));
        assertEquals(2, CallRoutes.bluetoothIndex("bt:2"));
        assertEquals("earpiece", CallRoutes.idOfRoute(EARPIECE, -1));
        assertEquals("speaker", CallRoutes.idOfRoute(SPEAKER, -1));
        assertEquals("wired", CallRoutes.idOfRoute(WIRED, -1));
        assertEquals("bt:1", CallRoutes.idOfRoute(BLUETOOTH, 1));
        assertEquals("bt:0", CallRoutes.idOfRoute(BLUETOOTH, -1));
        assertEquals(null, CallRoutes.idOfRoute(0, -1));
    }

    @Test
    public void bluetoothConnectIsAskedOnlyAtTheFirstBluetoothChoiceFromAndroid12() {
        assertTrue(CallRoutes.asksBluetooth(31, "bt:0", true));
        assertTrue(CallRoutes.asksBluetooth(35, "bt:1", true));
        assertFalse("asked before: granted, refused or never again", CallRoutes.asksBluetooth(31, "bt:0", false));
        assertFalse("Android 11 has no such permission", CallRoutes.asksBluetooth(30, "bt:0", true));
        assertFalse("another route", CallRoutes.asksBluetooth(31, "speaker", true));
        assertFalse(CallRoutes.asksBluetooth(31, null, true));
    }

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
