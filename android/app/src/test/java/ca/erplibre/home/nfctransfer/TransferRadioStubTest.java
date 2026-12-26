package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.Test;

/**
 * Source check of the two TransferRadio classes: a -PnoNfcTransfer build
 * compiles the stub instead of the radio, so every non-private static
 * method the app calls exists in both with the same return and parameter
 * types, and the stub holds none of the classes the build removes.
 */
public class TransferRadioStubTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path RADIO =
        Paths.get("src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java");
    private static final Path STUB =
        Paths.get("src/nonfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java");

    /** A static method header: modifiers, return type, name, parameters. */
    private static final Pattern METHOD = Pattern.compile(
        "(?m)^\\s*((?:(?:public|protected|private|static|final|synchronized)\\s+)+)"
            + "([\\w.<>\\[\\], ?]+?)\\s+(\\w+)\\s*\\(([^)]*)\\)");

    private static String read(Path p) throws IOException {
        assertTrue(p.toAbsolutePath().toString(), Files.isRegularFile(p));
        return new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
    }

    /** « visibility return name(type, type) » of every non-private static method. */
    private static Set<String> signatures(String src) {
        Set<String> out = new TreeSet<>();
        Matcher m = METHOD.matcher(src);
        while (m.find()) {
            String mods = " " + m.group(1).trim() + " ";
            if (!mods.contains(" static ") || mods.contains(" private ")) continue;
            String visibility = mods.contains(" public ") ? "public" : mods.contains(" protected ") ? "protected" : "package";
            StringBuilder types = new StringBuilder();
            for (String param : m.group(4).split(",")) {
                String p = param.trim().replaceAll("^final\\s+", "");
                if (p.isEmpty()) continue;
                if (types.length() > 0) types.append(", ");
                types.append(p.substring(0, p.lastIndexOf(' ')).replaceAll("\\s+", ""));
            }
            out.add(visibility + " " + m.group(2).trim() + " " + m.group(3) + "(" + types + ")");
        }
        return out;
    }

    @Test
    public void same_static_signatures() throws Exception {
        Set<String> radio = signatures(read(RADIO));
        Set<String> stub = signatures(read(STUB));
        assertTrue(radio.toString(), radio.contains("public boolean hceSupported(Context)"));
        assertTrue(radio.toString(), radio.contains("public void preferHce(Activity)"));
        assertTrue(radio.toString(), radio.contains("public void unpreferHce(Activity)"));
        assertTrue(radio.toString(), radio.contains("public boolean hceRouted(Context)"));
        assertTrue(radio.toString(), radio.contains("public boolean wifiReady(Context)"));
        assertTrue(radio.toString(), radio.contains("public boolean locationOff(Context)"));
        assertTrue(radio.toString(), radio.contains("public int wifiBlock(Context)"));
        assertTrue(radio.toString(), radio.contains("public WifiGroup startGroup(Context, SecureRandom, long)"));
        assertTrue(radio.toString(), radio.contains("public Socket join(Context, String, String, int, long)"));
        assertTrue(radio.toString(), radio.contains("public void stop(Context)"));
        assertEquals(radio, stub);
    }

    @Test
    public void stub_holds_none_of_the_removed_classes() throws Exception {
        String stub = read(STUB);
        assertFalse(stub.contains("android.net.wifi.p2p"));
        assertFalse(stub.contains("android.nfc.cardemulation"));
        assertFalse(stub.contains("ServerSocket"));
        assertFalse(stub.contains("TransferHceService"));
        assertFalse(stub.contains("WifiP2pManager"));
        assertTrue(stub.contains("new TransferFailure(\"removed\")"));
        assertTrue(stub.contains("public final class TransferRadio"));
        assertTrue(read(RADIO).contains("public final class TransferRadio"));
    }
}
