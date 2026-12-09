package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.pm.PackageManager;
import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/**
 * The text, vCard and geo: alias follows the NFC tool setting: the
 * manifest's enabled state while the tool is on, disabled while it is
 * off, and a state already right is left alone. The disable waits while
 * a task of the app has the alias for root.
 */
public class NfcCardAliasTest {

    @Test
    public void tool_on_keeps_the_manifest_state() {
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, NfcCardAlias.stateFor(true));
    }

    @Test
    public void tool_off_disables_the_alias() {
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, NfcCardAlias.stateFor(false));
    }

    @Test
    public void a_fresh_install_with_the_tool_on_needs_no_write() {
        assertFalse(NfcCardAlias.needsChange(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, true));
    }

    @Test
    public void turning_the_tool_off_disables_once() {
        assertTrue(NfcCardAlias.needsChange(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, false));
        assertFalse(NfcCardAlias.needsChange(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, false));
    }

    @Test
    public void turning_the_tool_back_on_restores_the_manifest_state() {
        assertTrue(NfcCardAlias.needsChange(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, true));
    }

    @Test
    public void an_explicit_enabled_state_returns_to_the_manifest_state() {
        assertTrue(NfcCardAlias.needsChange(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, true));
    }

    @Test
    public void a_task_started_by_the_alias_delays_the_disable() {
        assertTrue(NfcCardAlias.mustWait(false,
            Arrays.asList("ca.erplibre.home.MainActivity", NfcCardAlias.CLASS_NAME)));
    }

    @Test
    public void a_task_started_from_the_launcher_lets_the_disable_through() {
        assertFalse(NfcCardAlias.mustWait(false,
            Collections.singletonList("ca.erplibre.home.MainActivity")));
        assertFalse(NfcCardAlias.mustWait(false, Collections.<String>emptyList()));
    }

    @Test
    public void enabling_never_waits() {
        assertFalse(NfcCardAlias.mustWait(true, Collections.singletonList(NfcCardAlias.CLASS_NAME)));
    }
}
