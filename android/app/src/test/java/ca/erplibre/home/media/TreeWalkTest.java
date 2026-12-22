package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * TreeWalk over a fake provider: a folder holding media is an album, in
 * natural order of its path; hidden names, folders past MAX_DEPTH,
 * unreadable subfolders and names listed twice are left out, the last three
 * counted; the root's own failure propagates, also when the root is lost
 * after its first listing.
 */
public class TreeWalkTest {

    private static final String DIR = "vnd.android.document/directory";
    private static final TreeWalk.Uris URIS = docId -> "doc:" + docId;

    /** A fake provider: docId → children; a docId in failing throws its exception. */
    private static final class Fake implements TreeWalk.Children {
        final Map<String, List<TreeWalk.Child>> tree = new HashMap<>();
        final Map<String, RuntimeException> failing = new HashMap<>();
        final Set<String> unreadable = new HashSet<>();
        /** docId → the exception every listing after its first one throws. */
        final Map<String, Exception> failingLater = new HashMap<>();
        final Map<String, Integer> listings = new HashMap<>();
        int calls;

        Fake dir(String parent, String docId, String name) {
            add(parent, new TreeWalk.Child(docId, name, DIR, null, null, true));
            tree.putIfAbsent(docId, new ArrayList<>());
            return this;
        }

        Fake file(String parent, String docId, String name, String mime, Long size, Long modified) {
            add(parent, new TreeWalk.Child(docId, name, mime, size, modified, false));
            return this;
        }

        private void add(String parent, TreeWalk.Child child) {
            tree.computeIfAbsent(parent, k -> new ArrayList<>()).add(child);
        }

        @Override
        public List<TreeWalk.Child> list(String docId) throws IOException {
            calls++;
            int listing = listings.merge(docId, 1, Integer::sum);
            Exception later = failingLater.get(docId);
            if (later != null && listing > 1) {
                if (later instanceof IOException) throw (IOException) later;
                throw (RuntimeException) later;
            }
            if (failing.containsKey(docId)) throw failing.get(docId);
            if (unreadable.contains(docId)) throw new IOException("unreadable " + docId);
            List<TreeWalk.Child> children = tree.get(docId);
            return children == null ? Collections.emptyList() : children;
        }
    }

    /** The tree of the plan: media at the root and in two discs, a cover, a hidden folder, an empty one. */
    private static Fake sample() {
        return new Fake()
            .file("root", "intro", "01 Intro.mp3", "audio/mpeg", 10L, 1L)
            .dir("root", "disc10", "Disc 10")
            .file("disc10", "video", "video.mp4", "video/mp4", null, null)
            .dir("root", "disc2", "Disc 2")
            .file("disc2", "a10", "10 a.flac", "audio/flac", null, null)
            .file("disc2", "b2", "2 b.flac", "audio/flac", null, null)
            .file("root", "cover", "cover.jpg", "image/jpeg", null, 5L)
            .file("root", "folderpng", "folder.png", "image/png", null, 9L)
            .dir("root", "cache", ".cache")
            .file("cache", "x", "x.mp3", "audio/mpeg", null, null)
            .file("root", "notes", "notes.txt", "text/plain", null, null)
            .dir("root", "empty", "Empty")
            .file("empty", "readme", "readme.txt", "text/plain", null, null);
    }

    private static TreeWalk.Result walk(Fake fake) throws IOException {
        return TreeWalk.walk("root", fake, URIS, new AtomicBoolean(false), (folders, files) -> { });
    }

    private static List<String> relPaths(TreeWalk.Result result) {
        List<String> out = new ArrayList<>();
        for (TreeWalk.Folder f : result.folders) out.add(f.relPath);
        return out;
    }

    private static TreeWalk.Folder folder(TreeWalk.Result result, String relPath) {
        for (TreeWalk.Folder f : result.folders) if (f.relPath.equals(relPath)) return f;
        throw new AssertionError("no folder " + relPath);
    }

    @Test
    public void albums_are_the_folders_holding_media_in_natural_order() throws IOException {
        TreeWalk.Result result = walk(sample());
        assertEquals(Arrays.asList("", "Disc 2", "Disc 10"), relPaths(result));
        List<String> names = new ArrayList<>();
        for (TreeWalk.Folder f : result.folders) names.add(f.name);
        assertEquals(Arrays.asList("", "Disc 2", "Disc 10"), names);
    }

    @Test
    public void files_sort_in_file_order() throws IOException {
        TreeWalk.Folder disc2 = folder(walk(sample()), "Disc 2");
        assertEquals(2, disc2.files.size());
        assertEquals("2 b.flac", disc2.files.get(0).name);
        assertEquals("10 a.flac", disc2.files.get(1).name);
        assertEquals("doc:b2", disc2.files.get(0).uri);
        assertEquals("doc:a10", disc2.files.get(1).uri);
        assertEquals("audio", disc2.files.get(0).kind);
        assertEquals("audio/flac", disc2.files.get(0).mime);
        assertNull(disc2.coverUri);
    }

    @Test
    public void files_keep_their_size_and_date() throws IOException {
        TreeWalk.File intro = folder(walk(sample()), "").files.get(0);
        assertEquals("01 Intro.mp3", intro.name);
        assertEquals(Long.valueOf(10L), intro.size);
        assertEquals(Long.valueOf(1L), intro.lastModified);
    }

    @Test
    public void cover_file_is_the_best_ranked_image() throws IOException {
        TreeWalk.Folder root = folder(walk(sample()), "");
        assertEquals("doc:cover", root.coverUri);
        assertEquals(Long.valueOf(5L), root.coverModified);
    }

    @Test
    public void nested_paths_join_names() throws IOException {
        Fake fake = sample().dir("disc2", "cd1", "CD1").file("cd1", "t", "t.mp3", "audio/mpeg", null, null);
        TreeWalk.Folder cd1 = folder(walk(fake), "Disc 2/CD1");
        assertEquals("CD1", cd1.name);
        assertEquals("doc:t", cd1.files.get(0).uri);
    }

    @Test
    public void deeper_than_max_depth_is_skipped_and_counted() throws IOException {
        Fake fake = new Fake();
        String parent = "root";
        StringBuilder path = new StringBuilder();
        List<String> expected = new ArrayList<>();
        for (int i = 1; i <= 26; i++) {
            String id = "d" + i;
            fake.dir(parent, id, id).file(id, id + "x", "x.mp3", "audio/mpeg", null, null);
            path.append(path.length() == 0 ? "" : "/").append(id);
            if (i <= TreeWalk.MAX_DEPTH) expected.add(path.toString());
            parent = id;
        }
        TreeWalk.Result result = walk(fake);
        assertEquals(24, TreeWalk.MAX_DEPTH);
        assertEquals(expected, relPaths(result));
        assertEquals(1, result.skipped);
        assertEquals("a folder left out by depth lists the root once", 1, (int) fake.listings.get("root"));
    }

    @Test
    public void unreadable_subfolder_is_skipped_and_counted() throws IOException {
        Fake fake = sample();
        fake.unreadable.add("disc10");
        TreeWalk.Result result = walk(fake);
        assertEquals(Arrays.asList("", "Disc 2"), relPaths(result));
        assertEquals(1, result.skipped);
        assertEquals("the root is listed again after a subfolder failed", 2, (int) fake.listings.get("root"));
    }

    /** Every subfolder of sample() unreadable, the root listing once, then throwing failure. */
    private static Fake rootLostDuringTheWalk(Exception failure) {
        Fake fake = sample();
        fake.unreadable.addAll(Arrays.asList("disc10", "disc2", "empty"));
        fake.failingLater.put("root", failure);
        return fake;
    }

    @Test
    public void a_root_lost_during_the_walk_fails_it() throws IOException {
        try {
            walk(rootLostDuringTheWalk(new FileNotFoundException("volume gone")));
            fail("a volume gone during the walk fails it");
        } catch (FileNotFoundException expected) {
            assertEquals("volume gone", expected.getMessage());
        }
        try {
            walk(rootLostDuringTheWalk(new SecurityException("revoked")));
            fail("a grant withdrawn during the walk fails it");
        } catch (SecurityException expected) {
            assertEquals("revoked", expected.getMessage());
        }
    }

    @Test
    public void a_name_listed_twice_is_kept_once_and_counted() throws IOException {
        Fake fake = sample()
            .file("root", "intro-again", "01 Intro.mp3", "audio/mpeg", 20L, 2L)
            .dir("root", "disc2-again", "Disc 2")
            .file("disc2-again", "c3", "3 c.flac", "audio/flac", null, null);
        TreeWalk.Result result = walk(fake);
        assertEquals(Arrays.asList("", "Disc 2", "Disc 10"), relPaths(result));
        TreeWalk.Folder root = folder(result, "");
        assertEquals(1, root.files.size());
        assertEquals("doc:intro", root.files.get(0).uri);
        assertEquals(Arrays.asList("2 b.flac", "10 a.flac"),
            Arrays.asList(folder(result, "Disc 2").files.get(0).name, folder(result, "Disc 2").files.get(1).name));
        assertEquals(2, result.skipped);
        assertNull("the second « Disc 2 » is never listed", fake.listings.get("disc2-again"));
    }

    @Test
    public void subfolder_refusing_access_is_skipped_and_counted() throws IOException {
        Fake fake = sample();
        fake.failing.put("disc2", new SecurityException("refused"));
        fake.failing.put("disc10", new IllegalArgumentException("gone"));
        TreeWalk.Result result = walk(fake);
        assertEquals(Collections.singletonList(""), relPaths(result));
        assertEquals(2, result.skipped);
    }

    @Test
    public void root_security_exception_propagates() throws IOException {
        Fake fake = sample();
        fake.failing.put("root", new SecurityException("revoked"));
        try {
            walk(fake);
            fail("the root's failure propagates");
        } catch (SecurityException expected) {
            assertEquals("revoked", expected.getMessage());
        }
    }

    @Test
    public void root_io_exception_propagates() {
        Fake fake = sample();
        fake.unreadable.add("root");
        try {
            walk(fake);
            fail("the root's failure propagates");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().contains("root"));
        }
    }

    @Test
    public void cancel_stops_before_the_next_folder() throws IOException {
        Fake fake = sample();
        AtomicBoolean cancelled = new AtomicBoolean(false);
        try {
            TreeWalk.walk("root", fake, URIS, cancelled, (folders, files) -> cancelled.set(true));
            fail("a cancelled walk throws");
        } catch (CancellationException expected) {
            assertEquals(1, fake.calls);
        }
    }

    @Test
    public void progress_counts_folders_and_files() throws IOException {
        int[] last = new int[2];
        AtomicInteger calls = new AtomicInteger();
        TreeWalk.Result result = TreeWalk.walk("root", sample(), URIS, new AtomicBoolean(false),
            (folders, files) -> {
                calls.incrementAndGet();
                last[0] = folders;
                last[1] = files;
            });
        assertEquals(4, calls.get());
        assertEquals(4, last[0]);
        assertEquals(8, last[1]);
        assertEquals(0, result.skipped);
    }

    @Test
    public void ten_thousand_files_in_one_walk() throws IOException {
        Fake fake = new Fake();
        int album = 0;
        for (int g = 1; g <= 20; g++) {
            String group = String.format("G%02d", g);
            fake.dir("root", group, group);
            for (int a = 0; a < 25; a++) {
                album++;
                String name = String.format("A%03d", album);
                fake.dir(group, name, name);
                for (int t = 1; t <= 20; t++) {
                    fake.file(name, name + "-" + t, t + " Track.mp3", "audio/mpeg", 1000L + t, 1L);
                }
            }
        }
        TreeWalk.Result result = walk(fake);
        assertEquals(500, result.folders.size());
        int files = 0;
        for (TreeWalk.Folder f : result.folders) files += f.files.size();
        assertEquals(10_000, files);
        assertEquals(521, fake.calls);
        assertEquals(0, result.skipped);
        assertEquals("G01/A001", result.folders.get(0).relPath);
        assertEquals("1 Track.mp3", result.folders.get(0).files.get(0).name);
        assertEquals("20 Track.mp3", result.folders.get(0).files.get(19).name);
    }
}
