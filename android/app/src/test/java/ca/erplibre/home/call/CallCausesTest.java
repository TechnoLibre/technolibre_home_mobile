package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.telecom.DisconnectCause;

import org.junit.Test;

public class CallCausesTest {

    @Test
    public void localIsLocal() {
        assertEquals(DisconnectCause.LOCAL, CallCauses.disconnectCode("local"));
    }

    @Test
    public void remoteIsRemote() {
        assertEquals(DisconnectCause.REMOTE, CallCauses.disconnectCode("remote"));
    }

    @Test
    public void noAnswerIsRemote() {
        assertEquals(DisconnectCause.REMOTE, CallCauses.disconnectCode("no_answer"));
    }

    @Test
    public void rejectedIsRejected() {
        assertEquals(DisconnectCause.REJECTED, CallCauses.disconnectCode("rejected"));
    }

    @Test
    public void missedIsMissed() {
        assertEquals(DisconnectCause.MISSED, CallCauses.disconnectCode("missed"));
    }

    @Test
    public void cancelledIsCanceled() {
        assertEquals(DisconnectCause.CANCELED, CallCauses.disconnectCode("cancelled"));
    }

    @Test
    public void answeredElsewhereIsAnsweredElsewhere() {
        assertEquals(DisconnectCause.ANSWERED_ELSEWHERE, CallCauses.disconnectCode("answered_elsewhere"));
    }

    @Test
    public void kickedIsOther() {
        assertEquals(DisconnectCause.OTHER, CallCauses.disconnectCode("kicked"));
    }

    @Test
    public void networkIsError() {
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode("network"));
    }

    @Test
    public void errorIsError() {
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode("error"));
    }

    @Test
    public void sfuUnsupportedIsError() {
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode("sfu_unsupported"));
    }

    @Test
    public void busyIsBusy() {
        assertEquals(DisconnectCause.BUSY, CallCauses.disconnectCode("busy"));
    }

    @Test
    public void anUnknownCauseIsAnError() {
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode("hung_up_twice"));
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode(""));
        assertEquals(DisconnectCause.ERROR, CallCauses.disconnectCode(null));
    }

    @Test
    public void knowsExactlyTheTwelveCausesOfTheApp() {
        String[] known = {
            "local", "remote", "no_answer", "rejected", "missed", "cancelled",
            "answered_elsewhere", "kicked", "network", "error", "sfu_unsupported", "busy",
        };
        for (String cause : known) assertTrue(cause, CallCauses.isKnown(cause));
        assertFalse(CallCauses.isKnown("hung_up_twice"));
        assertFalse(CallCauses.isKnown("LOCAL"));
        assertFalse(CallCauses.isKnown(""));
        assertFalse(CallCauses.isKnown(null));
    }
}
