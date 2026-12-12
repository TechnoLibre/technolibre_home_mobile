package ca.erplibre.home.card;

import static org.junit.Assert.assertEquals;

import android.app.Activity;
import android.provider.Settings;

import java.util.ArrayList;
import java.util.Arrays;

import org.junit.Test;

public class WifiRequestTest {

    @Test
    public void securityPicksThePassphrase() {
        assertEquals(WifiRequest.Passphrase.WPA2, WifiRequest.passphraseFor("wpa"));
        assertEquals(WifiRequest.Passphrase.WPA3, WifiRequest.passphraseFor("sae"));
        assertEquals(WifiRequest.Passphrase.NONE, WifiRequest.passphraseFor("open"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void wepIsRefused() {
        WifiRequest.passphraseFor("wep");
    }

    @Test(expected = IllegalArgumentException.class)
    public void anUnknownSecurityIsRefused() {
        WifiRequest.passphraseFor("eap");
    }

    @Test(expected = IllegalArgumentException.class)
    public void aMissingSecurityIsRefused() {
        WifiRequest.passphraseFor(null);
    }

    @Test(expected = IllegalArgumentException.class)
    public void emptySsidIsRefused() {
        WifiRequest.checkSsid("");
    }

    @Test(expected = IllegalArgumentException.class)
    public void nullSsidIsRefused() {
        WifiRequest.checkSsid(null);
    }

    @Test
    public void aNamedSsidPasses() {
        WifiRequest.checkSsid("Atelier-Exemple");
    }

    @Test
    public void theResultListGivesTheOutcome() {
        assertEquals("saved", WifiRequest.outcome(Activity.RESULT_OK,
            list(Settings.ADD_WIFI_RESULT_SUCCESS)));
        assertEquals("exists", WifiRequest.outcome(Activity.RESULT_OK,
            list(Settings.ADD_WIFI_RESULT_ALREADY_EXISTS)));
        assertEquals("failed", WifiRequest.outcome(Activity.RESULT_OK,
            list(Settings.ADD_WIFI_RESULT_ADD_OR_UPDATE_FAILED)));
        assertEquals("failed", WifiRequest.outcome(Activity.RESULT_CANCELED,
            list(Settings.ADD_WIFI_RESULT_ADD_OR_UPDATE_FAILED)));
    }

    @Test
    public void withoutAListTheResultCodeGivesTheOutcome() {
        assertEquals("cancelled", WifiRequest.outcome(Activity.RESULT_CANCELED, null));
        assertEquals("cancelled", WifiRequest.outcome(Activity.RESULT_CANCELED, list()));
        assertEquals("saved", WifiRequest.outcome(Activity.RESULT_OK, null));
    }

    private static ArrayList<Integer> list(Integer... codes) {
        return new ArrayList<>(Arrays.asList(codes));
    }
}
