package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The player's positions and last queue in its own prefs: saved, replaced,
 * dated, finished, forgotten with their root, and nothing but its keys.
 */
public class ResumeStoreTest {

    private static final String A = "8edcf75868ca6a4a2b45d4ea";
    private static final String B = "0123456789abcdef01234567";
    private static final String TREE = "content://com.android.externalstorage.documents/tree/primary%3AMusic";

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

    private static LastSession last(String albumId, String rootId) throws JSONException {
        JSONObject album = new JSONObject()
            .put("albumId", albumId)
            .put("albumName", "Disc 2")
            .put("rootId", rootId);
        if ("phone".equals(rootId)) {
            album.put("rootKind", "mediastore").put("rootUri", "mediastore:external").put("relPath", "Music");
        } else {
            album.put("rootKind", "saf").put("rootUri", TREE).put("relPath", "Disc 2");
        }
        return new LastSession(AlbumRef.parse(album), "2 b.flac", 61_000, false, "off",
            Collections.<String, String[]>emptyMap());
    }

    @Test
    public void a_position_is_saved_replaced_and_read() {
        ResumeStore s = new ResumeStore(new Memory());
        assertNull(s.position(A));
        s.savePosition(A, "r1", "2 b.flac", 61_000, 1767225600000L);
        ResumeStore.Saved p = s.position(A);
        assertEquals(A, p.albumId);
        assertEquals("r1", p.rootId);
        assertEquals("2 b.flac", p.fileName);
        assertEquals(61_000, p.positionMs);
        assertEquals("2026-01-01T00:00:00.000Z", p.updatedAt);
        s.savePosition(A, "r1", "10 a.flac", 5_000, 1767225600123L);
        p = s.position(A);
        assertEquals("10 a.flac", p.fileName);
        assertEquals(5_000, p.positionMs);
        assertEquals("2026-01-01T00:00:00.123Z", p.updatedAt);
        assertEquals(1, s.positions().size());
    }

    @Test
    public void a_finished_album_leaves_a_dated_tombstone() {
        ResumeStore s = new ResumeStore(new Memory());
        s.savePosition(A, "r1", "2 b.flac", 61_000, 1767225600000L);
        s.finish(A, "r1", 1767225601000L);
        ResumeStore.Saved p = s.position(A);
        assertNull(p.fileName);
        assertEquals(0, p.positionMs);
        assertEquals("r1", p.rootId);
        assertEquals("2026-01-01T00:00:01.000Z", p.updatedAt);
        List<ResumeStore.Saved> all = s.positions();
        assertEquals(1, all.size());
        assertEquals(A, all.get(0).albumId);
        assertNull(all.get(0).fileName);
    }

    @Test
    public void positions_are_listed_by_album_id() {
        ResumeStore s = new ResumeStore(new Memory());
        s.savePosition(A, "r1", "2 b.flac", 61_000, 1767225600000L);
        s.savePosition(B, "r2", "1 c.flac", 4_000, 1767225600000L);
        List<ResumeStore.Saved> all = s.positions();
        assertEquals(2, all.size());
        assertEquals(B, all.get(0).albumId);
        assertEquals(A, all.get(1).albumId);
    }

    @Test
    public void forget_root_takes_its_positions_and_its_last_session() throws JSONException {
        ResumeStore s = new ResumeStore(new Memory());
        s.savePosition(A, "r1", "2 b.flac", 61_000, 1767225600000L);
        s.savePosition(B, "r2", "1 c.flac", 4_000, 1767225600000L);
        s.saveLast(last(A, "r1"));
        s.forgetRoot("r1");
        assertNull(s.position(A));
        assertNotNull(s.position(B));
        assertEquals(1, s.positions().size());
        assertNull(s.last());

        s.saveLast(last(B, "r2"));
        s.forgetRoot("r1");
        assertNotNull(s.last());
        assertEquals(B, s.last().album.albumId);
    }

    @Test
    public void forgetting_the_phone_source_takes_its_albums() throws JSONException {
        ResumeStore s = new ResumeStore(new Memory());
        s.savePosition(A, "phone", "2 b.flac", 61_000, 1767225600000L);
        s.savePosition(B, "r2", "1 c.flac", 4_000, 1767225600000L);
        s.saveLast(last(A, "phone"));
        s.forgetRoot("phone");
        assertNull(s.position(A));
        assertNotNull(s.position(B));
        assertNull(s.last());
    }

    @Test
    public void an_unparsable_last_session_is_dropped() {
        Memory b = new Memory();
        b.put("last", "{");
        ResumeStore s = new ResumeStore(b);
        assertNull(s.last());
        assertFalse(b.keys().contains("last"));
    }

    @Test
    public void an_unparsable_position_reads_as_none() {
        Memory b = new Memory();
        b.put("pos." + A, "{");
        b.put("pos." + B, "[]");
        ResumeStore s = new ResumeStore(b);
        assertNull(s.position(A));
        assertTrue(s.positions().isEmpty());
    }

    @Test
    public void the_last_session_is_saved_and_cleared() throws JSONException {
        ResumeStore s = new ResumeStore(new Memory());
        assertNull(s.last());
        s.saveLast(last(A, "r1"));
        assertEquals("2 b.flac", s.last().fileName);
        assertEquals(61_000, s.last().positionMs);
        s.clearLast();
        assertNull(s.last());
    }

    @Test
    public void only_its_own_keys() throws JSONException {
        Memory b = new Memory();
        b.put("strings", "{}");
        ResumeStore s = new ResumeStore(b);
        s.savePosition(A, "r1", "2 b.flac", 61_000, 1767225600000L);
        s.finish(B, "r2", 1767225600000L);
        s.saveLast(last(A, "r1"));
        for (String key : b.keys()) {
            assertTrue(key, "strings".equals(key) || "last".equals(key) || key.startsWith("pos."));
        }
        assertEquals(4, b.keys().size());
    }
}
