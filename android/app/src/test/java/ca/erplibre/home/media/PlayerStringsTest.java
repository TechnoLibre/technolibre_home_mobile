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
    public void the_video_window_labels_fall_back_to_french() {
        PlayerStrings s = new PlayerStrings(null);
        assertEquals("Fermer la vidéo", s.get("close_video"));
        assertEquals("Fenêtre vidéo", s.get("video_window"));
        assertEquals("Réduire la vidéo", s.get("reduce_video"));
        assertEquals("Agrandir la vidéo", s.get("enlarge_video"));
        assertEquals("Plein écran", s.get("full_screen"));
        assertEquals("Déplacer à gauche", s.get("move_left"));
        assertEquals("Déplacer à droite", s.get("move_right"));
    }

    @Test
    public void the_media_tag_texts_fall_back_to_french() {
        PlayerStrings s = new PlayerStrings(null);
        assertEquals("Album introuvable : {name}", s.get("tag_not_found"));
        assertEquals("Plusieurs albums « {name} » : ouvrez l'appli pour choisir.", s.get("tag_ambiguous"));
        assertEquals("Ce tag média n'est pas lisible.", s.get("tag_unreadable"));
        assertEquals("L'accès au dossier de l'album a été retiré : ouvrez l'appli.", s.get("tag_denied"));
        assertEquals("Le tag média n'a pas pu lancer la lecture.", s.get("tag_failed"));
        assertEquals("Rien ne joue.", s.get("tag_nothing"));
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
