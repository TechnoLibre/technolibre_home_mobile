package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/**
 * The exported activity's intents carry extras another app wrote, and
 * unparcelling them may throw. Every read of an intent extra in
 * MainActivity, NfcPlugin and StreamDeckPlugin sits in a method that
 * catches that, or is only called from one:
 *
 * <ul>
 *   <li>MainActivity.isDeckWake catches it itself;
 *   <li>NfcPlugin.LaunchExtras' reads run only inside NfcLaunchGuard.take;
 *   <li>NfcPlugin.takeSharedContact reads inside a try, streamOf only from there;
 *   <li>StreamDeckPlugin reads EXTRA_DEVICE only through AttachedDevice.of.
 * </ul>
 *
 * The test reads the sources: an extra read in any other method fails it.
 * The method of a read is the last method declaration above it.
 */
public class LaunchExtrasSourceTest {

    private static final String SRC = "src/main/java/ca/erplibre/home/";

    /** A call reading an intent extra: getBooleanExtra, getParcelableExtra, ... */
    private static final Pattern EXTRA_READ = Pattern.compile("\\.get\\w*Extra\\(");

    /** A method declaration line; group 1 is its name. */
    private static final Pattern METHOD = Pattern.compile(
        "^\\s*(?:@\\w+(?:\\([^)]*\\))?\\s+)*(?:(?:public|protected|private|static|final|synchronized)\\s+)*"
            + "[\\w<>\\[\\], ?]+\\s+(\\w+)\\s*\\([^;{]*\\)\\s*(?:throws [\\w., ]+)?\\{\\s*$",
        Pattern.MULTILINE);

    /** Words the declaration pattern also matches after "else" or a type. */
    private static final Set<String> NOT_METHODS = new HashSet<>(Arrays.asList(
        "if", "for", "while", "switch", "catch", "synchronized"));

    private static String read(String path) throws Exception {
        File file = new File(SRC + path);
        assertTrue(file.getAbsolutePath(), file.isFile());
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    /** The method enclosing each extra read of {@code source}, in order. */
    private static List<String> methodsReading(String source) {
        List<String> methods = new ArrayList<>();
        Matcher read = EXTRA_READ.matcher(source);
        while (read.find()) {
            String name = "<none>";
            Matcher method = METHOD.matcher(source);
            while (method.find() && method.start() < read.start()) {
                if (!NOT_METHODS.contains(method.group(1))
                        && !method.group().trim().matches("(?:return|else|new|throw)\\b.*")) {
                    name = method.group(1);
                }
            }
            methods.add(name);
        }
        return methods;
    }

    private static void assertOnlyIn(String path, String... allowed) throws Exception {
        Set<String> ok = new HashSet<>(Arrays.asList(allowed));
        List<String> methods = methodsReading(read(path));
        assertTrue(path + ": no extra read found", !methods.isEmpty());
        for (String m : methods) {
            if (!ok.contains(m)) fail(path + ": intent extra read outside a guarded method, in " + m);
        }
    }

    private static int count(String source, String needle) {
        int n = 0;
        for (int i = source.indexOf(needle); i >= 0; i = source.indexOf(needle, i + 1)) n++;
        return n;
    }

    @Test
    public void main_activity_reads_extras_only_in_is_deck_wake() throws Exception {
        assertOnlyIn("MainActivity.java", "isDeckWake");
    }

    @Test
    public void nfc_plugin_reads_extras_only_in_guarded_methods() throws Exception {
        assertOnlyIn("nfc/NfcPlugin.java",
            "handled", "hasTag", "firstMessage", "takeSharedContact", "streamOf");
    }

    @Test
    public void launch_extras_are_read_only_through_the_guard() throws Exception {
        String source = read("nfc/NfcPlugin.java");
        assertEquals(count(source, "new LaunchExtras("),
            count(source, "NfcLaunchGuard.take(new LaunchExtras("));
        // streamOf: its declaration and one call, inside takeSharedContact's try.
        assertEquals(2, count(source, "streamOf("));
        assertTrue(source.contains("            stream = streamOf(intent);\n"));
    }

    @Test
    public void stream_deck_reads_the_attached_device_only_through_its_guard() throws Exception {
        String source = read("streamdeck/StreamDeckPlugin.java");
        assertOnlyIn("streamdeck/StreamDeckPlugin.java", "handleOnNewIntent");
        Matcher read = EXTRA_READ.matcher(source);
        while (read.find()) {
            String before = source.substring(Math.max(0, read.start() - 80), read.start());
            assertTrue("EXTRA_DEVICE read outside AttachedDevice.of",
                before.contains("AttachedDevice.of("));
        }
    }
}
