package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

/** The titles of the security alerts and their notification ids. */
public class SecurityAlertsTest {

    @Test
    public void title_replaces_the_app() throws Exception {
        JSONObject texts = new JSONObject()
            .put("titles", new JSONObject().put("accessibility_added", "Nouvel accès d'accessibilité : {app}"));
        assertEquals("Nouvel accès d'accessibilité : Lecteur",
            SecurityAlerts.title(texts, "accessibility_added", "Lecteur", "fallback {app}"));
    }

    @Test
    public void a_missing_kind_falls_back_to_a_non_empty_text() throws Exception {
        JSONObject texts = new JSONObject().put("titles", new JSONObject());
        assertEquals("Débogage USB activé",
            SecurityAlerts.title(texts, "usb_debugging_on", null, "Débogage USB activé"));
        assertEquals("Lecteur", SecurityAlerts.title(null, "accessibility_added", "Lecteur", "{app}"));
        String none = SecurityAlerts.title(null, "usb_debugging_on", null, null);
        assertFalse(none.isEmpty());
        assertFalse(SecurityAlerts.title(new JSONObject().put("titles", new JSONObject().put("x", "")),
            "x", "a", null).isEmpty());
    }

    @Test
    public void a_missing_app_reads_as_a_question_mark() throws Exception {
        JSONObject texts = new JSONObject().put("titles", new JSONObject().put("installer_added", "Installe : {app}"));
        assertEquals("Installe : ?", SecurityAlerts.title(texts, "installer_added", null, null));
    }

    @Test
    public void ids_stay_clear_of_the_scan_notice() {
        assertEquals(9410, SecurityAlerts.SUMMARY_ID);
        assertEquals(9411, SecurityAlerts.ALERT_ID_BASE);
        assertEquals(64, SecurityAlerts.ALERT_SLOTS);
        assertEquals(9411, SecurityAlerts.alertId(0));
        assertEquals(9411 + 63, SecurityAlerts.alertId(63));
        assertEquals(9411, SecurityAlerts.alertId(64));
        assertEquals(9411 + 1, SecurityAlerts.alertId(-63));
        assertEquals("security_alerts", SecurityAlerts.CHANNEL_ID);
        assertEquals("ca.erplibre.home.SECURITY_ALERTS", SecurityAlerts.GROUP);
    }

    @Test
    public void each_risky_kind_has_a_fallback_string() throws IOException {
        String strings = new String(Files.readAllBytes(Paths.get("src/main/res/values/strings.xml")),
            StandardCharsets.UTF_8);
        assertTrue(strings.contains("name=\"security_alerts_channel_name\""));
        assertTrue(strings.contains("name=\"security_alerts_summary\""));
        for (String kind : DeviceWatchMath.RISKY) {
            assertTrue(kind, strings.contains("name=\"security_alert_" + kind + "\""));
        }
        String alerts = new String(Files.readAllBytes(Paths.get("src/main/java/ca/erplibre/home/SecurityAlerts.java")),
            StandardCharsets.UTF_8);
        for (String kind : DeviceWatchMath.RISKY) {
            assertTrue(kind, alerts.contains("R.string.security_alert_" + kind));
        }
    }
}
