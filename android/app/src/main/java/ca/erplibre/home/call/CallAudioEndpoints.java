package ca.erplibre.home.call;

import android.bluetooth.BluetoothDevice;
import android.os.Build;
import android.os.OutcomeReceiver;
import android.telecom.CallAudioState;
import android.telecom.CallEndpoint;
import android.telecom.CallEndpointException;
import android.telecom.Connection;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;

import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The audio routes of one connection, the only class that knows how each
 * Android version lists and switches them: API 34+ CallEndpoint
 * (requestCallEndpointChange), API 28 to 33 CallAudioState with its
 * Bluetooth devices (setAudioRoute, requestBluetoothAudio), API 26 and 27
 * CallAudioState alone (setAudioRoute). Ids are CallRoutes'. Each change
 * Telecom reports goes to the page as the "endpoints" event (the list) and
 * the "endpoint" event (the id of the current route).
 *
 * On API 31 to 33 a Bluetooth device's name needs BLUETOOTH_CONNECT: a
 * refused permission lists the device as CallRoutes.UNNAMED_BLUETOOTH and
 * the route still works.
 */
@RequiresApi(api = Build.VERSION_CODES.O)
final class CallAudioEndpoints {

    private final Connection connection;
    private final String callId;
    private CallAudioState audioState;
    private List<CallEndpoint> endpoints = new ArrayList<>();
    private CallEndpoint endpoint;

    CallAudioEndpoints(Connection connection, String callId) {
        this.connection = connection;
        this.callId = callId;
    }

    /** Telecom's new CallAudioState; the routes come from it below API 34. */
    synchronized void onAudioState(CallAudioState state) {
        audioState = state;
        if (Build.VERSION.SDK_INT < 34) emit();
    }

    @RequiresApi(api = 34)
    synchronized void onAvailable(List<CallEndpoint> available) {
        endpoints = new ArrayList<>(available);
        emit();
    }

    @RequiresApi(api = 34)
    synchronized void onCurrent(CallEndpoint current) {
        endpoint = current;
        emit();
    }

    /** The CallAudioState route Telecom reports now, 0 before the first. */
    synchronized int route() {
        return audioState == null ? 0 : audioState.getRoute();
    }

    /** Sends the page the routes and the current one. */
    synchronized void emit() {
        JSObject list = CallPlugin.event(callId, "endpoints");
        list.put("endpoints", CallRoutes.toJson(routes()));
        CallPlugin.emit(list, false);
        JSObject current = CallPlugin.event(callId, "endpoint");
        current.put("endpoint", currentId());
        CallPlugin.emit(current, false);
    }

    private List<CallRoutes.Route> routes() {
        if (Build.VERSION.SDK_INT >= 34) {
            List<String> names = new ArrayList<>();
            for (CallEndpoint e : endpoints) names.add(String.valueOf(e.getEndpointName()));
            return CallRoutes.fromEndpoints(types(), names);
        }
        if (audioState == null) return Collections.emptyList();
        return CallRoutes.fromMask(audioState.getSupportedRouteMask(), bluetoothNames());
    }

    /** One name per Bluetooth device Telecom supports (API 28+), UNNAMED_BLUETOOTH when unreadable. */
    @SuppressWarnings("MissingPermission")
    private List<String> bluetoothNames() {
        List<String> names = new ArrayList<>();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || audioState == null) return names;
        for (BluetoothDevice d : audioState.getSupportedBluetoothDevices()) {
            String name;
            try {
                name = d.getName();
            } catch (SecurityException e) {
                name = null;
            }
            names.add(name == null ? CallRoutes.UNNAMED_BLUETOOTH : name);
        }
        return names;
    }

    private String currentId() {
        if (Build.VERSION.SDK_INT >= 34) {
            if (endpoint == null) return null;
            String[] ids = CallRoutes.endpointIds(types());
            for (int i = 0; i < endpoints.size(); i++) {
                if (endpoints.get(i).getIdentifier().equals(endpoint.getIdentifier())) return ids[i];
            }
            return null;
        }
        if (audioState == null) return null;
        int index = -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && audioState.getActiveBluetoothDevice() != null) {
            index = new ArrayList<>(audioState.getSupportedBluetoothDevices())
                .indexOf(audioState.getActiveBluetoothDevice());
        }
        return CallRoutes.idOfRoute(audioState.getRoute(), index);
    }

    private int[] types() {
        int[] types = new int[endpoints.size()];
        for (int i = 0; i < types.length; i++) types[i] = endpoints.get(i).getEndpointType();
        return types;
    }

    /**
     * Asks Telecom for the route of id; false when the call has no such
     * route. Telecom's answer comes back as a route change.
     */
    @SuppressWarnings("deprecation")
    synchronized boolean request(String id) {
        if (Build.VERSION.SDK_INT >= 34) {
            String[] ids = CallRoutes.endpointIds(types());
            for (int i = 0; i < ids.length; i++) {
                if (id.equals(ids[i])) {
                    requestEndpoint(endpoints.get(i));
                    return true;
                }
            }
            return false;
        }
        int route = CallRoutes.routeOfId(id);
        if (audioState == null || route == 0 || (audioState.getSupportedRouteMask() & route) == 0) return false;
        int bt = CallRoutes.bluetoothIndex(id);
        if (bt >= 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            List<BluetoothDevice> devices = new ArrayList<>(audioState.getSupportedBluetoothDevices());
            if (bt < devices.size()) {
                connection.requestBluetoothAudio(devices.get(bt));
                return true;
            }
            if (bt > 0) return false;
        }
        connection.setAudioRoute(route);
        return true;
    }

    /**
     * Asks Telecom again for the route of id, as the speakerphone guard
     * does when Telecom leaves it for the speaker. Below API 34 only.
     */
    void restore(String id) {
        if (id != null && Build.VERSION.SDK_INT < 34) request(id);
    }

    @RequiresApi(api = 34)
    private void requestEndpoint(CallEndpoint e) {
        connection.requestCallEndpointChange(e, Runnable::run, new OutcomeReceiver<Void, CallEndpointException>() {
            @Override
            public void onResult(Void result) {
                // The change arrives through onCallEndpointChanged.
            }

            @Override
            public void onError(@NonNull CallEndpointException error) {
                Log.w(CallPlugin.TAG, CallSpeakerGuard.LINE_PREFIX + "{\"kind\":\"endpoint_refused\",\"code\":"
                    + error.getCode() + "}");
            }
        });
    }
}
