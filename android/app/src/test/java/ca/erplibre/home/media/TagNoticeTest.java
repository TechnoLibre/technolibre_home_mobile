package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

/**
 * The text a media tag that could not act shows: one per failure code,
 * nothing for a tag superseded by a later one, a short message rather than
 * a notification when nothing plays, and a message too when the app may
 * not post notifications; a message on a locked phone shows in the tag
 * screen's window, where the keyguard does not hide it.
 */
public class TagNoticeTest {

    private static void maps(String code, String key, boolean toast) {
        TagNotice.Notice n = TagNotice.of(code);
        assertEquals(code, key, n.key);
        assertEquals(code, toast, n.toast);
    }

    @Test
    public void each_code_has_its_text_and_superseded_says_nothing() {
        maps("not_found", "tag_not_found", false);
        maps("ambiguous", "tag_ambiguous", false);
        maps("invalid_arguments", "tag_unreadable", false);
        maps("denied", "tag_denied", false);
        maps("uri_not_allowed", "tag_denied", false);
        maps("nothing_playing", "tag_nothing", true);
        maps("empty", "tag_failed", false);
        maps("failed", "tag_failed", false);
        maps("unavailable", "tag_failed", false);
        maps(null, "tag_failed", false);
        assertNull(TagNotice.of("superseded"));
        assertEquals("tag_failed", TagNotice.FAILED.key);
        assertFalse(TagNotice.FAILED.toast);

        PlayerStrings fallback = new PlayerStrings(null);
        assertEquals("Album introuvable : Album A", TagNotice.text(fallback, "tag_not_found", "Album A"));
        assertEquals("Album introuvable : ", TagNotice.text(fallback, "tag_not_found", null));
        assertEquals("Plusieurs albums « Disc 2 » : ouvrez l'appli pour choisir.",
            TagNotice.text(fallback, "tag_ambiguous", "Disc 2"));
        assertEquals("Rien ne joue.", TagNotice.text(fallback, "tag_nothing", "Album A"));

        Map<String, String> mirrored = new HashMap<>();
        mirrored.put("tag_not_found", "Album not found: {name}");
        assertEquals("Album not found: Album A",
            TagNotice.text(new PlayerStrings(mirrored), "tag_not_found", "Album A"));
    }

    @Test
    public void a_name_holding_the_placeholder_is_put_once() {
        assertEquals("Album introuvable : {name}",
            TagNotice.text(new PlayerStrings(null), "tag_not_found", "{name}"));
    }

    @Test
    public void a_refused_notification_falls_back_to_a_toast() {
        TagNotice.Notice notFound = TagNotice.of("not_found");
        assertFalse(TagNotice.asToast(notFound, true));
        assertTrue(TagNotice.asToast(notFound, false));
        TagNotice.Notice nothing = TagNotice.of("nothing_playing");
        assertTrue(TagNotice.asToast(nothing, true));
        assertTrue(TagNotice.asToast(nothing, false));
    }

    @Test
    public void a_message_on_a_locked_phone_shows_in_the_window() {
        TagNotice.Notice nothing = TagNotice.of("nothing_playing");
        assertEquals(TagNotice.Where.TOAST, TagNotice.where(nothing, true, false));
        assertEquals(TagNotice.Where.WINDOW, TagNotice.where(nothing, true, true));
        TagNotice.Notice unlock = new TagNotice.Notice(TagLock.UNLOCK_FIRST, true);
        assertEquals(TagNotice.Where.WINDOW, TagNotice.where(unlock, true, true));
        assertEquals(TagNotice.Where.WINDOW, TagNotice.where(unlock, false, true));
    }

    @Test
    public void a_notification_stays_one_on_a_locked_phone() {
        TagNotice.Notice notFound = TagNotice.of("not_found");
        assertEquals(TagNotice.Where.NOTIFICATION, TagNotice.where(notFound, true, true));
        assertEquals(TagNotice.Where.NOTIFICATION, TagNotice.where(notFound, true, false));
        assertEquals(TagNotice.Where.WINDOW, TagNotice.where(notFound, false, true));
        assertEquals(TagNotice.Where.TOAST, TagNotice.where(notFound, false, false));
    }
}
