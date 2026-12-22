package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * FolderPath walks a relative path down a tree one directory at a time,
 * as TreeWalk named it: the first directory of each name, never a file.
 */
public class FolderPathTest {

    private static final String DIR = "vnd.android.document/directory";

    /** docId → children; list of a docId in failing throws SecurityException. */
    private static final class Fake implements TreeWalk.Children {
        final Map<String, List<TreeWalk.Child>> tree = new HashMap<>();
        String failing;

        Fake dir(String parent, String docId, String name) {
            tree.computeIfAbsent(parent, k -> new ArrayList<>())
                .add(new TreeWalk.Child(docId, name, DIR, null, null, true));
            tree.putIfAbsent(docId, new ArrayList<>());
            return this;
        }

        Fake file(String parent, String docId, String name) {
            tree.computeIfAbsent(parent, k -> new ArrayList<>())
                .add(new TreeWalk.Child(docId, name, "audio/flac", 1L, 1L, false));
            return this;
        }

        @Override
        public List<TreeWalk.Child> list(String docId) throws IOException {
            if (docId.equals(failing)) throw new SecurityException("revoked");
            List<TreeWalk.Child> kids = tree.get(docId);
            if (kids == null) throw new FileNotFoundException(docId);
            return kids;
        }
    }

    @Test
    public void empty_path_is_the_root() throws IOException {
        assertEquals("root", FolderPath.resolve(new Fake(), "root", ""));
    }

    @Test
    public void nested_segments_follow_directories() throws IOException {
        Fake f = new Fake().dir("root", "d2", "Disc 2").dir("d2", "cd1", "CD1").dir("d2", "cd2", "CD2");
        assertEquals("cd1", FolderPath.resolve(f, "root", "Disc 2/CD1"));
    }

    @Test
    public void a_file_with_the_name_is_not_a_folder() throws IOException {
        Fake f = new Fake().file("root", "f", "Disc 2").dir("root", "d2", "Disc 2").dir("root", "d2b", "Disc 2");
        assertEquals("d2", FolderPath.resolve(f, "root", "Disc 2"));
    }

    @Test
    public void a_missing_segment_is_not_found() throws IOException {
        Fake f = new Fake().dir("root", "d2", "Disc 2");
        try {
            FolderPath.resolve(f, "root", "Disc 3");
            fail("not found");
        } catch (FileNotFoundException e) {
            assertEquals("Disc 3", e.getMessage());
        }
    }

    @Test
    public void a_hidden_folder_is_never_an_album() throws IOException {
        Fake f = new Fake().dir("root", "h", ".hidden");
        try {
            FolderPath.resolve(f, "root", ".hidden");
            fail("hidden");
        } catch (FileNotFoundException e) {
            assertEquals(".hidden", e.getMessage());
        }
    }

    @Test
    public void a_root_security_exception_propagates() throws IOException {
        Fake f = new Fake().dir("root", "d2", "Disc 2");
        f.failing = "root";
        try {
            FolderPath.resolve(f, "root", "Disc 2");
            fail("denied");
        } catch (SecurityException e) {
            assertEquals("revoked", e.getMessage());
        }
    }
}
