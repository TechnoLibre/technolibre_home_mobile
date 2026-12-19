package ca.erplibre.home.spike;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class SpikeAudioGuardTest {

    private static JSONObject parse(String line) throws Exception {
        assertTrue(line, line.startsWith("[spike] "));
        return new JSONObject(line.substring("[spike] ".length()));
    }

    @Test
    public void aSpeakerphoneLineNamesItsGuard() throws Exception {
        JSONObject o = parse(SpikeAudioGuard.speakerphoneLine(7, true, "speaker", "telecom", 1234L));
        assertEquals("speakerphone", o.getString("kind"));
        assertEquals(7, o.getInt("guard"));
        assertTrue(o.getBoolean("on"));
        assertEquals("speaker", o.getString("route"));
        assertEquals("telecom", o.getString("by"));
        assertEquals(1234L, o.getLong("t"));
    }

    @Test
    public void twoGuardsWriteLinesThatTellThemApart() throws Exception {
        JSONObject first = parse(SpikeAudioGuard.speakerphoneLine(1, false, "earpiece", "ineffective", 5L));
        JSONObject second = parse(SpikeAudioGuard.speakerphoneLine(2, false, "earpiece", "ineffective", 5L));
        assertFalse(first.getInt("guard") == second.getInt("guard"));
    }

    @Test
    public void aStaleGuardLineNamesTheGuardThatStopped() throws Exception {
        JSONObject o = parse(SpikeAudioGuard.staleLine(3, 99L));
        assertEquals("guard_stale", o.getString("kind"));
        assertEquals(3, o.getInt("guard"));
        assertEquals(99L, o.getLong("t"));
    }
}
