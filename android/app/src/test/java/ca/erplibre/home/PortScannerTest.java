package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.net.ConnectException;
import java.net.InetAddress;
import java.net.ServerSocket;

/**
 * One TCP connect on the loopback: a listening port answers OPEN, the same
 * port closed answers CLOSED. Only a refusal reads CLOSED.
 */
public class PortScannerTest {

    @Test
    public void open_then_closed_on_the_loopback() throws Exception {
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        int port;
        try (ServerSocket server = new ServerSocket(0, 1, loopback)) {
            port = server.getLocalPort();
            assertEquals(PortScanner.Result.OPEN, PortScanner.probe(loopback, port, 200, null));
        }
        assertEquals(PortScanner.Result.CLOSED, PortScanner.probe(loopback, port, 200, null));
    }

    @Test
    public void only_a_refusal_reads_closed() {
        // Linux errno values: ECONNREFUSED 111, ENETUNREACH 101, EACCES 13
        assertTrue(PortScanner.refusal(111, 111));
        assertFalse(PortScanner.refusal(101, 111));
        assertFalse(PortScanner.refusal(13, 111));
        assertTrue(PortScanner.refusal(null, 111));
        assertTrue(PortScanner.refused(new ConnectException("refused")));
    }
}
