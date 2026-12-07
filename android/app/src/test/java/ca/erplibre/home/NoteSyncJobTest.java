package ca.erplibre.home;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NoteSyncJobTest {

    @Test
    public void onlyChatMessagesGoOnTheChatChannel() {
        assertTrue(NoteSyncJob.chatOnly(3, 0, 3));
    }

    @Test
    public void notesOrConflictsBesideTheMessagesKeepTheNotesChannel() {
        assertFalse(NoteSyncJob.chatOnly(4, 0, 3));
        assertFalse(NoteSyncJob.chatOnly(3, 1, 3));
        assertFalse(NoteSyncJob.chatOnly(2, 0, 0));
        assertFalse(NoteSyncJob.chatOnly(0, 0, 0));
    }

    @Test
    public void theChatChannelIsItsOwn() {
        assertNotEquals("note_sync", NoteSyncJob.CHAT_CHANNEL_ID);
        // Not under chat push's prefixes, whose channels it deletes when no account names them
        assertFalse(NoteSyncJob.CHAT_CHANNEL_ID.startsWith("chat."));
        assertFalse(NoteSyncJob.CHAT_CHANNEL_ID.startsWith("inbox."));
    }
}
