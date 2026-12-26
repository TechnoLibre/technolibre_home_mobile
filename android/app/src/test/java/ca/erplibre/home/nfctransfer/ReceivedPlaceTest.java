package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.junit.Test;

public class ReceivedPlaceTest {

    private static final String HASHED = "Chanson Exemple-[0-9a-f]{12}\\.mp3";

    @Test
    public void paths_per_family() {
        assertEquals("Pictures/ERPLibre/Reçus/", ReceivedPlace.RELATIVE_PICTURES);
        assertEquals("Music/ERPLibre/Reçus/", ReceivedPlace.RELATIVE_MUSIC);
        assertEquals(ReceivedPlace.RELATIVE_PICTURES, ReceivedPlace.relativePath("image"));
        assertEquals(ReceivedPlace.RELATIVE_MUSIC, ReceivedPlace.relativePath("audio"));
        assertEquals("Pictures/ERPLibre/Reçus", ReceivedPlace.legacyDir("image"));
        assertEquals("Music/ERPLibre/Reçus", ReceivedPlace.legacyDir("audio"));
        // The legacy folder and the MediaStore relative path name the same place.
        assertEquals(ReceivedPlace.relativePath("audio"), ReceivedPlace.legacyDir("audio") + "/");
    }

    @Test
    public void free_name_counts_then_hashes() {
        assertEquals("Chanson Exemple.mp3", ReceivedPlace.freeName("Chanson Exemple.mp3", n -> false));

        Set<String> taken = new HashSet<>(Arrays.asList("Chanson Exemple.mp3"));
        assertEquals("Chanson Exemple (1).mp3", ReceivedPlace.freeName("Chanson Exemple.mp3", taken::contains));
        taken.add("Chanson Exemple (1).mp3");
        assertEquals("Chanson Exemple (2).mp3", ReceivedPlace.freeName("Chanson Exemple.mp3", taken::contains));

        // The extension is the text after the last dot; a name without one gets the counter at its end.
        assertEquals("Photo.v2 (1).jpg", ReceivedPlace.freeName("Photo.v2.jpg", "Photo.v2.jpg"::equals));
        assertEquals("fichier-recu (1)", ReceivedPlace.freeName("fichier-recu", "fichier-recu"::equals));

        // 999 counted names taken: the next one carries 12 hex digits instead.
        List<String> asked = new ArrayList<>();
        String hashed = ReceivedPlace.freeName("Chanson Exemple.mp3", n -> {
            asked.add(n);
            return !n.matches(HASHED);
        });
        assertTrue(hashed, hashed.matches(HASHED));
        assertEquals("Chanson Exemple (999).mp3", asked.get(999));
        assertEquals(1001, asked.size());

        // A hashed name already taken draws another.
        List<String> hashes = new ArrayList<>();
        String second = ReceivedPlace.freeName("Chanson Exemple.mp3", n -> {
            if (!n.matches(HASHED)) return true;
            hashes.add(n);
            return hashes.size() == 1;
        });
        assertEquals(2, hashes.size());
        assertEquals(hashes.get(1), second);
        assertNotEquals(hashes.get(0), second);
    }

    @Test
    public void free_name_gives_up_when_every_name_is_taken() {
        try {
            ReceivedPlace.freeName("Chanson Exemple.mp3", n -> true);
            fail("a folder where every name is taken has no free name");
        } catch (IllegalStateException expected) {
            // The saver maps it to save_failed.
        }
    }

    @Test
    public void unknown_family_throws() {
        for (String family : new String[] {"video", "text", "", "Image", null}) {
            try {
                ReceivedPlace.relativePath(family);
                fail("relativePath " + family);
            } catch (IllegalArgumentException expected) {
                // Only the two families ContentSniff answers have a place.
            }
            try {
                ReceivedPlace.legacyDir(family);
                fail("legacyDir " + family);
            } catch (IllegalArgumentException expected) {
                // Same rule for the folder below API 29.
            }
        }
    }
}
