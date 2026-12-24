package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * The texts the player shows outside the WebView (notification channel,
 * Stop button, the notice of a resume Android refused, the labels of the
 * video window and of its buttons and TalkBack actions, the notices of a
 * media tag, whose "{name}" stands for the album name the tag carries,
 * and the message of a tag that waits for the phone to be unlocked),
 * in the app's language. JavaScript sends them with each play request and
 * with each mirror of the library (MediaPlayerPlugin.mirrorLibrary); write
 * keeps them under the key "strings" of the player's prefs, so a service
 * started with the app closed, or a tag touched before any playback, reads
 * them too. A mirrored non-empty value wins, else the French FALLBACK,
 * else the key itself. A stored value that does not parse as a JSON object
 * reads as no mirror; an empty or null request keeps the mirror there is.
 * No Android type.
 */
final class PlayerStrings {

    static final String KEY = "strings";

    static final Map<String, String> FALLBACK;

    static {
        Map<String, String> f = new HashMap<>();
        f.put("channel", "Lecture de médias");
        f.put("stop", "Arrêter");
        f.put("resume_failed", "La lecture n'a pas pu reprendre : touchez pour ouvrir l'appli.");
        f.put("close_video", "Fermer la vidéo");
        f.put("video_window", "Fenêtre vidéo");
        f.put("reduce_video", "Réduire la vidéo");
        f.put("enlarge_video", "Agrandir la vidéo");
        f.put("full_screen", "Plein écran");
        f.put("move_left", "Déplacer à gauche");
        f.put("move_right", "Déplacer à droite");
        f.put("tag_not_found", "Album introuvable : {name}");
        f.put("tag_ambiguous", "Plusieurs albums « {name} » : ouvrez l'appli pour choisir.");
        f.put("tag_unreadable", "Ce tag média n'est pas lisible.");
        f.put("tag_denied", "L'accès au dossier de l'album a été retiré : ouvrez l'appli.");
        f.put("tag_failed", "Le tag média n'a pas pu lancer la lecture.");
        f.put("tag_nothing", "Rien ne joue.");
        f.put("tag_unlock_first", "Déverrouillez le téléphone, puis touchez le tag à nouveau.");
        FALLBACK = Collections.unmodifiableMap(f);
    }

    private final Map<String, String> mirrored;

    PlayerStrings(Map<String, String> mirrored) {
        this.mirrored = mirrored == null ? Collections.<String, String>emptyMap() : mirrored;
    }

    String get(String key) {
        String value = mirrored.get(key);
        if (value != null && !value.isEmpty()) return value;
        value = FALLBACK.get(key);
        return value != null ? value : key;
    }

    static PlayerStrings read(PlayerPrefs.Backing b) {
        String raw = b.get(KEY);
        if (raw == null) return new PlayerStrings(null);
        try {
            return new PlayerStrings(PlayRequest.strings(new JSONObject(raw)));
        } catch (JSONException e) {
            return new PlayerStrings(null);
        }
    }

    static void write(PlayerPrefs.Backing b, Map<String, String> strings) {
        if (strings == null || strings.isEmpty()) return;
        b.put(KEY, new JSONObject(strings).toString());
    }
}
