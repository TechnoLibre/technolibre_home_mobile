package ca.erplibre.home.call;

import android.annotation.SuppressLint;
import android.telecom.DisconnectCause;

/**
 * Maps the end causes of the app's calls (callMachine's EndCause) to the
 * Telecom DisconnectCause codes a self-managed connection reports. Plain
 * JVM: the codes are compile-time constants.
 */
public final class CallCauses {

    private CallCauses() {}

    /**
     * The DisconnectCause code of an end cause; an unknown or null cause is
     * ERROR. ANSWERED_ELSEWHERE is an API 25 constant, inlined at compile
     * time; below 26 no Telecom call exists to receive it.
     */
    @SuppressLint("InlinedApi")
    public static int disconnectCode(String cause) {
        if (cause == null) return DisconnectCause.ERROR;
        switch (cause) {
            case "local":
                return DisconnectCause.LOCAL;
            case "remote":
            case "no_answer":
                return DisconnectCause.REMOTE;
            case "rejected":
                return DisconnectCause.REJECTED;
            case "missed":
                return DisconnectCause.MISSED;
            case "cancelled":
                return DisconnectCause.CANCELED;
            case "answered_elsewhere":
                return DisconnectCause.ANSWERED_ELSEWHERE;
            case "kicked":
                return DisconnectCause.OTHER;
            case "busy":
                return DisconnectCause.BUSY;
            case "network":
            case "error":
            case "sfu_unsupported":
            default:
                return DisconnectCause.ERROR;
        }
    }

    /** Whether cause is one of the app's twelve end causes, spelled exactly. */
    public static boolean isKnown(String cause) {
        if (cause == null) return false;
        switch (cause) {
            case "local":
            case "remote":
            case "no_answer":
            case "rejected":
            case "missed":
            case "cancelled":
            case "answered_elsewhere":
            case "kicked":
            case "network":
            case "error":
            case "sfu_unsupported":
            case "busy":
                return true;
            default:
                return false;
        }
    }
}
