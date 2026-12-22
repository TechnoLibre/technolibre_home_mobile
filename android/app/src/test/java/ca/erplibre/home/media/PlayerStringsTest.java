package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** The player's own texts: the app's mirrored language first, French before the app ever sent one. */
public class PlayerStringsTest {

    /** PlayerPrefs.Backing over a map. */
    private static final class Memory implements PlayerPrefs.Backing {
        final Map<String, String> values = new HashMap<>();

        @Override
        public String get(String key) {
            return values.get(key);
        }

        @Override
        public void put(String key, String value) {
            values.put(key, value);
        }

        @Override
        public void remove(String key) {
            values.remove(key);
        }

        @Override
        public Set<String> keys() {
            return values.keySet();
        }
    }

    @Test
    public void fallback_is_french() {
        PlayerStrings s = new PlayerStrings(null);
        assertEquals("Lecture de médias", s.get("channel"));
        assertEquals("Arrêter", s.get("stop"));
        assertEquals("x", s.get("x"));
        assertEquals("La lecture n'a pas pu reprendre : touchez pour ouvrir l'appli.", s.get("resume_failed"));
    }

    @Test
    public void a_mirrored_value_wins_unless_empty() {
        Map<String, String> mirrored = new HashMap<>();
        mirrored.put("stop", "Stop");
        mirrored.put("channel", "");
        PlayerStrings s = new PlayerStrings(mirrored);
        assertEquals("Stop", s.get("stop"));
        assertEquals("Lecture de médias", s.get("channel"));
    }

    @Test
    public void written_strings_read_back() {
        Memory b = new Memory();
        PlayerStrings.write(b, Collections.singletonMap("stop", "Stop"));
        assertEquals("Stop", PlayerStrings.read(b).get("stop"));
        assertEquals("Lecture de médias", PlayerStrings.read(b).get("channel"));
    }

    @Test
    public void an_empty_request_keeps_the_mirror() {
        Memory b = new Memory();
        PlayerStrings.write(b, Collections.singletonMap("stop", "Stop"));
        PlayerStrings.write(b, Collections.emptyMap());
        PlayerStrings.write(b, null);
        assertEquals("Stop", PlayerStrings.read(b).get("stop"));
    }

    @Test
    public void garbage_reads_as_no_mirror() {
        Memory b = new Memory();
        b.put("strings", "{");
        assertEquals("Arrêter", PlayerStrings.read(b).get("stop"));
        b.put("strings", "[]");
        assertEquals("Arrêter", PlayerStrings.read(b).get("stop"));
    }
}
