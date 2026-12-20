package ca.erplibre.home.spike;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class CallProbeIntentsTest {

    @Test
    public void aDebuggableBuildWithTheSwitchOnKeepsTheJoin() {
        assertEquals("42", CallProbeIntents.joinToKeep(true, true, "42"));
        assertNull(CallProbeIntents.ignoreReason(true, true));
    }

    @Test
    public void aReleaseBuildDropsTheJoinEvenWithTheSwitchOn() {
        assertNull(CallProbeIntents.joinToKeep(false, true, "42"));
        assertEquals(CallProbeIntents.NOT_DEBUGGABLE, CallProbeIntents.ignoreReason(false, true));
    }

    @Test
    public void theSwitchOffDropsTheJoinInADebuggableBuild() {
        assertNull(CallProbeIntents.joinToKeep(true, false, "42"));
        assertEquals(CallProbeIntents.PROBE_OFF, CallProbeIntents.ignoreReason(true, false));
    }

    @Test
    public void aReleaseBuildWithTheSwitchOffReportsTheBuildFirst() {
        assertNull(CallProbeIntents.joinToKeep(false, false, "42"));
        assertEquals(CallProbeIntents.NOT_DEBUGGABLE, CallProbeIntents.ignoreReason(false, false));
    }

    @Test
    public void noExtraKeepsNothing() {
        assertNull(CallProbeIntents.joinToKeep(true, true, null));
        assertNull(CallProbeIntents.joinToKeep(false, false, null));
    }
}
