package ca.erplibre.home.call;

import android.annotation.SuppressLint;
import android.content.Context;
import android.os.Build;

/**
 * What the platform does for the app's one call: Telecom on API 26+
 * (CallTelecomBackend), the app's own audio and notifications below
 * (CallLegacyBackend). The call's name, texts and session are in
 * CallSession before startOutgoing and reportIncoming run, and its slot is
 * claimed in CallRegistry. Methods for a call id that is not the app's
 * call do nothing.
 */
public interface CallBackend {

    /** Places the outgoing call; false when the platform refuses it. */
    boolean startOutgoing(String callId);

    /** Rings for an invitation, or shows it without ringing when silent; false when refused. */
    boolean reportIncoming(String callId, boolean silent);

    /**
     * The call's state from the page: "dialing", "connecting", "active" or
     * "held". connecting and active answer an incoming call; micLive says
     * whether the call service holds the microphone.
     */
    void setState(String callId, String state, boolean micLive);

    void setMuted(String callId, boolean muted);

    /** Asks for the audio route of endpointId, an id of the last "endpoints" event; false when unknown. */
    boolean requestEndpoint(String callId, String endpointId);

    /** Ends the call with an end cause of CallCauses, removes its notifications and forgets it. */
    void end(String callId, String cause);

    /** The process's backend, made at the first call for the device's API level. */
    static CallBackend shared(Context c) {
        return Shared.get(c);
    }

    /**
     * The backend for API level sdk: CallTelecomBackend from 26,
     * CallLegacyBackend below. Neither constructor calls Android, so c may
     * be null until the backend's first call.
     */
    // sdk is Build.VERSION.SDK_INT outside the tests: CallTelecomBackend is made from API 26 only.
    @SuppressLint("NewApi")
    static CallBackend forSdk(int sdk, Context c) {
        return sdk >= Build.VERSION_CODES.O ? new CallTelecomBackend(c) : new CallLegacyBackend(c);
    }

    /** Holds the process's backend. */
    final class Shared {
        private static CallBackend instance;

        private Shared() {}

        static synchronized CallBackend get(Context c) {
            if (instance == null) instance = forSdk(Build.VERSION.SDK_INT, c.getApplicationContext());
            return instance;
        }
    }
}
