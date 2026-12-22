package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The live connection of CallConnectionService.make, with plain strings for connections. */
public class CallConnectionsTest {

    @Test
    public void aConnectionOfACallNoLongerHeldIsEndedAndNeverCurrent() {
        CallConnections<String> line = new CallConnections<>();
        CallConnections.Made<String> m = line.made("a/1", null, "c1");
        assertTrue(m.ended);
        assertNull(m.previous);
        assertFalse(m.answer);
        assertNull(line.current());

        assertTrue(line.made("a/1", "a/2", "c1").ended);
        assertTrue(line.made(null, "a/2", "c1").ended);
        assertNull(line.current());
    }

    @Test
    public void anEndedConnectionLeavesTheLiveOneCurrent() {
        CallConnections<String> line = new CallConnections<>();
        assertFalse(line.made("a/1", "a/1", "c1").ended);
        assertTrue(line.made("a/2", "a/1", "c2").ended);
        assertEquals("c1", line.current());
    }

    @Test
    public void aNewCallHandsBackThePreviousConnectionToClose() {
        CallConnections<String> line = new CallConnections<>();
        CallConnections.Made<String> first = line.made("a/1", "a/1", "c1");
        assertFalse(first.ended);
        assertNull(first.previous);
        assertEquals("c1", line.current());

        CallConnections.Made<String> second = line.made("a/2", "a/2", "c2");
        assertFalse(second.ended);
        assertEquals("c1", second.previous);
        assertEquals("c2", line.current());
        assertNull(line.of("a/1"));
        assertEquals("c2", line.of("a/2"));

        // Closing the previous connection forgets nothing of the new one.
        line.forget("c1", "a/1");
        assertEquals("c2", line.current());
    }

    @Test
    public void anAnswerAskedBeforeTheConnectionIsHandedToItOnce() {
        CallConnections<String> line = new CallConnections<>();
        line.answerWhenCreated("a/1");
        assertTrue(line.made("a/1", "a/1", "c1").answer);
        assertFalse(line.made("a/1", "a/1", "c2").answer);
    }

    @Test
    public void anAnswerWaitsForItsOwnCallOnly() {
        CallConnections<String> line = new CallConnections<>();
        line.answerWhenCreated("a/1");
        assertFalse(line.made("a/2", "a/2", "c2").answer);
        line.forget("c2", "a/2");
        assertTrue(line.made("a/1", "a/1", "c1").answer);
    }

    @Test
    public void anEndedConnectionKeepsTheWaitingAnswer() {
        CallConnections<String> line = new CallConnections<>();
        line.answerWhenCreated("a/1");
        assertFalse(line.made("a/1", "a/9", "c1").answer);
        assertTrue(line.made("a/1", "a/1", "c2").answer);
    }

    @Test
    public void aDroppedAnswerIsNotGiven() {
        CallConnections<String> line = new CallConnections<>();
        line.answerWhenCreated("a/1");
        line.dropAnswer("a/2");
        line.dropAnswer(null);
        line.dropAnswer("a/1");
        assertFalse(line.made("a/1", "a/1", "c1").answer);
    }

    @Test
    public void forgetClearsOnlyTheCurrentConnectionAndItsCallsAnswer() {
        CallConnections<String> line = new CallConnections<>();
        line.made("a/1", "a/1", "c1");
        line.answerWhenCreated("a/1");
        line.forget("other", "a/2");
        assertEquals("c1", line.current());
        line.forget("c1", "a/1");
        assertNull(line.current());
        assertNull(line.of("a/1"));
        assertFalse(line.made("a/1", "a/1", "c2").answer);
    }

    @Test
    public void ofNamesTheCurrentConnectionOfItsCallOnly() {
        CallConnections<String> line = new CallConnections<>();
        assertNull(line.of("a/1"));
        line.made("a/1", "a/1", "c1");
        assertEquals("c1", line.of("a/1"));
        assertNull(line.of("a/2"));
        assertNull(line.of(null));
    }
}
