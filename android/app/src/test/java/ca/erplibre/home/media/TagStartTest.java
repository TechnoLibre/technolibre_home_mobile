package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.Player;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Where a media tag starts its album: never before its own track, never
 * over again when the same tag is touched twice, and a queued album moves
 * forward to a later track rather than resuming before it. A song played
 * alone resumes only its own last position.
 */
public class TagStartTest {

    private static final String ALBUM = "8edcf75868ca6a4a2b45d4ea";
    private static final String OTHER = "0123456789abcdef01234567";
    private static final List<String> THREE = Arrays.asList("01 a.mp3", "02 b.mp3", "10 c.mp3");

    private static ResumeStore.Saved saved(String file, long positionMs) {
        return new ResumeStore.Saved(ALBUM, "saf-0123456789abcdef", file, positionMs, "2026-01-01T00:00:00.000Z");
    }

    private static void start(TagStart.Start s, String file, long positionMs) {
        assertEquals(file, s.file);
        assertEquals(positionMs, s.positionMs);
    }

    private static LastSession last(String albumId, String file, boolean single) throws JSONException {
        AlbumRef ref = AlbumRef.parse(new JSONObject()
            .put("albumId", albumId)
            .put("albumName", "Album A")
            .put("rootId", "saf-0123456789abcdef")
            .put("rootKind", "saf")
            .put("rootUri", "content://com.example.docs/tree/music")
            .put("relPath", "Kids/Album A"));
        return new LastSession(ref, file, 42_000, false, "off", Collections.<String, String[]>emptyMap(), single);
    }

    @Test
    public void a_saved_position_at_or_after_the_tag_track_resumes() {
        start(TagStart.continueStart("02 b.mp3", saved("10 c.mp3", 61_000)), "10 c.mp3", 61_000);
        start(TagStart.continueStart("02 b.mp3", saved("02 b.mp3", 5_000)), "02 b.mp3", 5_000);
    }

    @Test
    public void a_position_before_the_tag_track_starts_at_the_tag_track() {
        start(TagStart.continueStart("02 b.mp3", saved("01 a.mp3", 30_000)), "02 b.mp3", 0);
        start(TagStart.continueStart("10 y.mp3", saved("2 x.mp3", 30_000)), "10 y.mp3", 0);
    }

    @Test
    public void a_finished_album_starts_at_the_tag_track() {
        start(TagStart.continueStart("02 b.mp3", saved(null, 0)), "02 b.mp3", 0);
        start(TagStart.continueStart(null, saved(null, 0)), null, 0);
        start(TagStart.continueStart("02 b.mp3", null), "02 b.mp3", 0);
        start(TagStart.continueStart(null, null), null, 0);
    }

    @Test
    public void no_tag_track_resumes_the_saved_position() {
        start(TagStart.continueStart(null, saved("10 c.mp3", 61_000)), "10 c.mp3", 61_000);
    }

    @Test
    public void the_same_tag_twice_resumes_without_restart() {
        assertTrue(TagStart.sameQueue(ALBUM, false, THREE, "01 a.mp3", Player.STATE_READY, ALBUM, false, null));
        assertTrue(TagStart.sameQueue(ALBUM, false, THREE, "02 b.mp3", Player.STATE_IDLE, ALBUM, false, null));
        assertFalse(TagStart.sameQueue(ALBUM, false, THREE, "10 c.mp3", Player.STATE_ENDED, ALBUM, false, null));
        assertFalse(TagStart.sameQueue(OTHER, false, THREE, "01 a.mp3", Player.STATE_READY, ALBUM, false, null));
        assertFalse(TagStart.sameQueue(null, false, THREE, "01 a.mp3", Player.STATE_READY, ALBUM, false, null));
        assertFalse(TagStart.sameQueue(ALBUM, false, Collections.<String>emptyList(), null, Player.STATE_IDLE,
            ALBUM, false, null));
        List<String> one = Collections.singletonList("02 b.mp3");
        assertTrue(TagStart.sameQueue(ALBUM, true, one, "02 b.mp3", Player.STATE_READY, ALBUM, true, "02 b.mp3"));
        assertFalse(TagStart.sameQueue(ALBUM, true, one, "02 b.mp3", Player.STATE_READY, ALBUM, true, "10 c.mp3"));
        assertFalse("a null file is never the queued song: the service names the first file before asking",
            TagStart.sameQueue(ALBUM, true, one, "02 b.mp3", Player.STATE_READY, ALBUM, true, null));
        List<String> first = Collections.singletonList("01 a.mp3");
        assertTrue("the first song alone, once named, resumes",
            TagStart.sameQueue(ALBUM, true, first, "01 a.mp3", Player.STATE_READY, ALBUM, true, "01 a.mp3"));
        assertFalse("a queued album is not the song alone",
            TagStart.sameQueue(ALBUM, false, THREE, "02 b.mp3", Player.STATE_READY, ALBUM, true, "02 b.mp3"));
        assertFalse("a song alone is not its album",
            TagStart.sameQueue(ALBUM, true, one, "02 b.mp3", Player.STATE_READY, ALBUM, false, "02 b.mp3"));
    }

    @Test
    public void a_tag_for_a_later_track_moves_a_queued_album_forward() {
        assertFalse(TagStart.sameQueue(ALBUM, false, THREE, "01 a.mp3", Player.STATE_READY, ALBUM, false, "10 c.mp3"));
        assertTrue(TagStart.sameQueue(ALBUM, false, THREE, "10 c.mp3", Player.STATE_READY, ALBUM, false, "02 b.mp3"));
        assertTrue(TagStart.sameQueue(ALBUM, false, THREE, "02 b.mp3", Player.STATE_READY, ALBUM, false, "02 b.mp3"));
        assertFalse("no current file says nothing of the track",
            TagStart.sameQueue(ALBUM, false, THREE, null, Player.STATE_READY, ALBUM, false, "02 b.mp3"));
        start(TagStart.continueStart("10 c.mp3", saved("01 a.mp3", 30_000)), "10 c.mp3", 0);
    }

    @Test
    public void a_single_song_resumes_its_own_last_position() throws JSONException {
        assertEquals(42_000L, TagStart.singleStart(ALBUM, "02 b.mp3", last(ALBUM, "02 b.mp3", true)));
        assertEquals(0L, TagStart.singleStart(ALBUM, "10 c.mp3", last(ALBUM, "02 b.mp3", true)));
        assertEquals(0L, TagStart.singleStart(ALBUM, "02 b.mp3", last(ALBUM, "02 b.mp3", false)));
        assertEquals(0L, TagStart.singleStart(OTHER, "02 b.mp3", last(ALBUM, "02 b.mp3", true)));
        assertEquals(0L, TagStart.singleStart(ALBUM, "02 b.mp3", null));
        assertEquals("a null file starts at 0: the service names the first file before asking",
            0L, TagStart.singleStart(ALBUM, null, last(ALBUM, "02 b.mp3", true)));
        assertEquals("the first song alone, once named, resumes",
            42_000L, TagStart.singleStart(ALBUM, "01 a.mp3", last(ALBUM, "01 a.mp3", true)));
    }

    @Test
    public void a_saved_file_gone_from_the_folder_starts_at_the_tag_track() {
        TagStart.Start s = TagStart.continueStart("02 b.mp3", saved("10 c.mp3", 61_000));
        List<AlbumQueue.Item> listed = Arrays.asList(
            new AlbumQueue.Item("01 a.mp3", "doc:01", "audio", null),
            new AlbumQueue.Item("02 b.mp3", "doc:02", "audio", null));
        AlbumQueue.Start queued = AlbumQueue.startOf(listed, s.file, s.positionMs, "02 b.mp3");
        assertEquals(1, queued.index);
        assertEquals(0L, queued.positionMs);
    }

    @Test
    public void a_start_without_a_file_keeps_none() {
        assertNull(TagStart.continueStart(null, null).file);
    }
}
