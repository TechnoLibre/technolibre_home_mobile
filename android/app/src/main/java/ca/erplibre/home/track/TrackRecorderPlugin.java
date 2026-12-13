package ca.erplibre.home.track;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.security.GeneralSecurityException;

/**
 * Bridge to {@link TrackRecorderService}. Transitions apply before the call
 * resolves, so a following {@code status()} reflects them. While loaded, the
 * plugin is the service's listener and forwards {@code point} and
 * {@code stateChanged} events to JS; points recorded while nothing listens
 * stay in the journal, which {@code readJournal} returns and
 * {@code ackJournal} trims.
 */
@CapacitorPlugin(name = "TrackRecorder")
public class TrackRecorderPlugin extends Plugin implements TrackRecorderService.Listener {

    @Override
    public void load() {
        TrackRecorderService.listener = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (TrackRecorderService.listener == this) {
            TrackRecorderService.listener = null;
        }
        super.handleOnDestroy();
    }

    @Override
    public void onPoint(String entryId, JSONObject point, boolean journaled) {
        try {
            JSObject data = JSObject.fromJSONObject(point);
            data.put("entryId", entryId);
            data.put("journaled", journaled);
            notifyListeners("point", data);
        } catch (Exception ignored) {
            // A journaled point is delivered by the next readJournal.
        }
    }

    @Override
    public void onStateChanged(String state, String entryId, boolean journalError) {
        JSObject data = new JSObject();
        data.put("state", state);
        data.put("entryId", entryId == null ? JSONObject.NULL : entryId);
        data.put("journalError", journalError);
        notifyListeners("stateChanged", data);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String entryId = call.getString("entryId");
        if (!TrackJournal.isValidEntryId(entryId)) {
            call.reject("invalid_entry_id");
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("no_location_permission");
            return;
        }
        try {
            // A recording whose points cannot be kept is refused up front.
            TrackRecorderService.journal(getContext());
        } catch (GeneralSecurityException | RuntimeException e) {
            call.reject("keystore_unavailable", e);
            return;
        }
        TrackRecorderService.endIfOrphaned(getContext());
        String error = TrackRecorderService.start(getContext(), entryId);
        if (error != null) {
            call.reject(error);
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        TrackRecorderService.pause(getContext());
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        TrackRecorderService.resume(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TrackRecorderService.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        TrackRecorderService.endIfOrphaned(getContext());
        SharedPreferences prefs = TrackRecorderService.prefs(getContext());
        String state = prefs.getString(TrackRecorderService.K_STATE, TrackRecorderService.STATE_IDLE);
        String entryId = prefs.getString(TrackRecorderService.K_ENTRY_ID, null);
        boolean idle = TrackRecorderService.STATE_IDLE.equals(state);
        JSObject ret = new JSObject();
        ret.put("state", state);
        ret.put("entryId", idle || entryId == null ? JSONObject.NULL : entryId);
        ret.put("seq", idle ? 0L : prefs.getLong(TrackRecorderService.K_SEQ, 0L));
        ret.put("distanceM", idle ? 0.0 : (double) prefs.getFloat(TrackRecorderService.K_DISTANCE_M, 0f));
        ret.put("journalError", !idle && prefs.getBoolean(TrackRecorderService.K_JOURNAL_ERROR, false));
        call.resolve(ret);
    }

    @PluginMethod
    public void readJournal(PluginCall call) {
        String entryId = call.getString("entryId");
        if (!TrackJournal.isValidEntryId(entryId)) {
            call.reject("invalid_entry_id");
            return;
        }
        try {
            JSArray points = new JSArray();
            for (JSONObject point : TrackRecorderService.journal(getContext()).read(entryId)) {
                points.put(point);
            }
            JSObject ret = new JSObject();
            ret.put("points", points);
            call.resolve(ret);
        } catch (GeneralSecurityException e) {
            call.reject("keystore_unavailable", e);
        } catch (Exception e) {
            call.reject("journal_error", e);
        }
    }

    @PluginMethod
    public void ackJournal(PluginCall call) {
        String entryId = call.getString("entryId");
        Double upToSeq = call.getDouble("upToSeq");
        if (!TrackJournal.isValidEntryId(entryId) || upToSeq == null) {
            call.reject("invalid_arguments");
            return;
        }
        try {
            TrackRecorderService.journal(getContext()).ackUpTo(entryId, upToSeq.longValue());
            call.resolve();
        } catch (GeneralSecurityException e) {
            call.reject("keystore_unavailable", e);
        } catch (Exception e) {
            call.reject("journal_error", e);
        }
    }
}
