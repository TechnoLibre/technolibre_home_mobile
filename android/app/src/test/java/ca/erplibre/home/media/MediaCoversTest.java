package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** MediaCovers: the rank of a folder's image, the album id a cover file (or one being written) may carry, and its file name. */
public class MediaCoversTest {

    private static final String ID = "8edcf75868ca6a4a2b45d4ea";

    @Test
    public void rank_orders_cover_then_folder_then_front() {
        assertEquals(0, MediaCovers.rank("Cover.JPG"));
        assertEquals(5, MediaCovers.rank("folder.png"));
        assertEquals(7, MediaCovers.rank("front.jpeg"));
        assertEquals(-1, MediaCovers.rank("back.jpg"));
        assertEquals(-1, MediaCovers.rank("cover.gif"));
    }

    @Test
    public void album_id_is_24_lower_case_hex() {
        assertTrue(MediaCovers.isAlbumId(ID));
        assertFalse(MediaCovers.isAlbumId("../../x"));
        assertFalse(MediaCovers.isAlbumId(ID.toUpperCase()));
        assertFalse(MediaCovers.isAlbumId(null));
    }

    @Test
    public void cover_file_names_its_album() {
        assertEquals("media_covers/" + ID + ".jpg", MediaCovers.relativeFile(ID));
        assertEquals(ID, MediaCovers.idOfFile(ID + ".jpg"));
        assertEquals(ID, MediaCovers.idOfFile(ID + ".jpg" + MediaCovers.PART));
        assertNull(MediaCovers.idOfFile(ID + ".part"));
        assertNull(MediaCovers.idOfFile("x.jpg"));
        assertNull(MediaCovers.idOfFile(ID + ".png"));
    }
}
