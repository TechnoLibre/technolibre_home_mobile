package ca.erplibre.home.nfctransfer;

import java.net.ServerSocket;

/**
 * A Wi-Fi Direct group this phone owns for one session: its network name
 * and passphrase, which WIFI_INFO carries to the receiver, and the server
 * socket bound to the group owner's address that the receiver connects to.
 * The socket's port is the one WIFI_INFO names.
 */
public final class WifiGroup {

    public final String ssid;
    public final String pass;
    public final ServerSocket server;

    public WifiGroup(String ssid, String pass, ServerSocket server) {
        this.ssid = ssid;
        this.pass = pass;
        this.server = server;
    }
}
