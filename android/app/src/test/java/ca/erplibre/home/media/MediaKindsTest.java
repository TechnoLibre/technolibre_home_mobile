package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** MediaKinds: audio or video by MIME, else by extension; playlists, hidden names and other files are none. */
public class MediaKindsTest {

    @Test
    public void audio_by_mime_or_extension() {
        assertEquals("audio", MediaKinds.kindOf("a.mp3", "audio/mpeg"));
        assertEquals("audio", MediaKinds.kindOf("a.MP3", null));
        assertEquals("audio", MediaKinds.kindOf("song.ogg", "application/ogg"));
        assertEquals("audio", MediaKinds.kindOf("noext", "audio/flac"));
    }

    @Test
    public void video_by_extension_when_the_mime_is_generic() {
        assertEquals("video", MediaKinds.kindOf("v.mkv", "application/octet-stream"));
        assertEquals("video", MediaKinds.kindOf("clip.mp4", "video/mp4"));
    }

    @Test
    public void playlists_hidden_names_and_other_files_are_not_media() {
        assertNull(MediaKinds.kindOf("list.m3u", "audio/x-mpegurl"));
        assertNull(MediaKinds.kindOf("list.m3u8", null));
        assertNull(MediaKinds.kindOf("radio.pls", "audio/x-scpls"));
        assertNull(MediaKinds.kindOf("cover.jpg", "image/jpeg"));
        assertNull(MediaKinds.kindOf(".hidden.mp3", "audio/mpeg"));
        assertNull(MediaKinds.kindOf("notes.txt", null));
    }

    @Test
    public void hidden_is_a_leading_dot() {
        assertTrue(MediaKinds.hidden(".cache"));
        assertFalse(MediaKinds.hidden("a.mp3"));
    }
}
