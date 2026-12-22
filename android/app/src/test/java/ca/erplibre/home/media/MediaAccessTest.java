package ca.erplibre.home.media;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * MediaAccess: from Android 13 the audio and video files are two
 * permissions, so two aliases and two dialogs; below, one storage
 * permission covers both, so one alias and one dialog.
 */
public class MediaAccessTest {

    @Test
    public void android_13_and_later_ask_audio_and_video_apart() {
        assertEquals("audio", MediaAccess.audioAlias(33));
        assertEquals("audio", MediaAccess.audioAlias(36));
        assertEquals("video", MediaAccess.videoAlias(33));
        assertArrayEquals(new String[] {"audio", "video"}, MediaAccess.aliasesFor(33));
    }

    @Test
    public void android_12_and_earlier_ask_storage_once() {
        assertEquals("storage", MediaAccess.audioAlias(32));
        assertEquals("storage", MediaAccess.videoAlias(24));
        assertArrayEquals(new String[] {"storage"}, MediaAccess.aliasesFor(32));
        assertArrayEquals(new String[] {"storage"}, MediaAccess.aliasesFor(24));
    }
}
