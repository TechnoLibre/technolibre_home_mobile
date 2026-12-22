package ca.erplibre.home.media;

import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Source check on MediaLibraryPlugin, whose picker and grant calls need a
 * Capacitor bridge and a device to run. The picker asks a read + write
 * persistable grant over a local tree; the answer takes read + write, then
 * read only, else rejects not_persisted; a release gives both modes back.
 * Every plugin method has its bridge function, and the plugin is registered.
 */
public class MediaLibraryPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java");

    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/MainActivity.java");

    /** The TS bridge, from the module directory. */
    private static final Path BRIDGE = Paths.get("../../src/plugins/mediaLibraryPlugin.ts");

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /** From {@code signature} up to the first line closing a member body. */
    private static String body(Path path, String signature) throws IOException {
        String src = read(path);
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        return src.substring(at, src.indexOf("\n    }", at));
    }

    @Test
    public void pick_root_opens_the_tree_picker_with_the_grant_flags() throws IOException {
        String pick = body(PLUGIN, "public void pickRoot(PluginCall call)");
        assertTrue(pick.contains("ACTION_OPEN_DOCUMENT_TREE"));
        assertTrue(pick.contains("TreeGrant.ASK"));
    }

    @Test
    public void pick_root_offers_local_folders_only() throws IOException {
        String pick = body(PLUGIN, "public void pickRoot(PluginCall call)");
        assertTrue(pick.contains("Intent.EXTRA_LOCAL_ONLY, true"));
    }

    @Test
    public void picked_root_takes_read_and_write_then_read_only() throws IOException {
        String picked = body(PLUGIN, "private void rootPicked(PluginCall call, ActivityResult result)");
        assertTrue(picked.contains("takePersistableUriPermission"));
        assertTrue(picked.contains("TreeGrant.toTake("));
        assertTrue(picked.contains("Intent.FLAG_GRANT_READ_URI_PERMISSION"));
        assertTrue(picked.contains("\"not_persisted\""));
    }

    @Test
    public void release_root_gives_back_both_modes() throws IOException {
        String release = body(PLUGIN, "public void releaseRoot(PluginCall call)");
        assertTrue(release.contains("releasePersistableUriPermission"));
        assertTrue(release.contains("TreeGrant.RELEASE"));
    }

    @Test
    public void every_plugin_method_is_in_the_bridge() throws IOException {
        String bridge = read(BRIDGE);
        Matcher m = Pattern.compile("@PluginMethod\\s+public void (\\w+)\\(").matcher(read(PLUGIN));
        boolean any = false;
        while (m.find()) {
            any = true;
            assertTrue(m.group(1) + " is in the bridge", bridge.contains(m.group(1) + "("));
        }
        assertTrue("the plugin declares methods", any);
    }

    @Test
    public void plugin_is_registered() throws IOException {
        assertTrue(read(ACTIVITY).contains("registerPlugin(MediaLibraryPlugin.class);"));
    }
}
