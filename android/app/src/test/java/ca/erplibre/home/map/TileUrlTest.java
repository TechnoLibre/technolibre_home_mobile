package ca.erplibre.home.map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Tile URL filling and the relative-path check every directory and file
 * argument of MapTiles goes through before it touches the disk.
 */
public class TileUrlTest {

    @Test
    public void fill_replaces_z_x_and_y() {
        assertEquals(
            "https://tiles.example.org/v/14/4823/5911.pbf",
            TileUrl.fill("https://tiles.example.org/v/{z}/{x}/{y}.pbf", 14, 4823, 5911));
    }

    @Test
    public void fill_replaces_every_occurrence() {
        assertEquals(
            "https://example.org/3/3/1/2?z=3",
            TileUrl.fill("https://example.org/{z}/{z}/{x}/{y}?z={z}", 3, 1, 2));
    }

    @Test
    public void a_relative_path_is_safe() {
        assertTrue(TileUrl.isSafeRelative("openfreemap/14/1/2"));
    }

    @Test
    public void a_parent_reference_is_refused() {
        assertFalse(TileUrl.isSafeRelative("../x"));
        assertFalse(TileUrl.isSafeRelative("source/../../x"));
        assertFalse(TileUrl.isSafeRelative("source/.."));
    }

    @Test
    public void an_absolute_path_is_refused() {
        assertFalse(TileUrl.isSafeRelative("/etc"));
    }

    @Test
    public void an_empty_or_missing_path_is_refused() {
        assertFalse(TileUrl.isSafeRelative(""));
        assertFalse(TileUrl.isSafeRelative(null));
    }

    @Test
    public void a_name_containing_dots_is_safe() {
        assertTrue(TileUrl.isSafeRelative("source/glyphs/Noto Sans Regular/0-255.pbf"));
        assertTrue(TileUrl.isSafeRelative("source/sprite/sprite@2x..json"));
    }
}
