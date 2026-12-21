package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on the camera preview screen and the HardwarePlugin method
 * that opens it, both of which need a camera and a Capacitor bridge to run.
 * CAMERA is asked from openCameraPreview only, a refusal gets the codes of
 * the QR scan, the preview is bound to the screen's own lifecycle, and an
 * id CameraX cannot open leaves the screen as unavailable.
 */
public class CameraPreviewSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/HardwarePlugin.java");

    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/CameraPreviewActivity.java");

    private static final Path MANIFEST = Paths.get("src/main/AndroidManifest.xml");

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

    private static int count(String haystack, String needle) {
        int n = 0;
        for (int at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) n++;
        return n;
    }

    @Test
    public void preview_reuses_qr_refusal_code() throws IOException {
        String callback = body(PLUGIN, "private void previewPermission(PluginCall call)");
        assertTrue(callback.contains("QrScanPlugin.refusalCode("));
    }

    @Test
    public void camera_asked_only_from_open_preview() throws IOException {
        assertEquals(1, count(read(PLUGIN), "requestPermissionForAlias"));
        String open = body(PLUGIN, "public void openCameraPreview(PluginCall call)");
        assertTrue(open.contains("requestPermissionForAlias"));
    }

    @Test
    public void binds_preview_to_its_own_lifecycle() throws IOException {
        String activity = read(ACTIVITY);
        assertTrue(activity.contains("bindToLifecycle(this"));
        assertFalse(activity.contains("ImageAnalysis"));
    }

    @Test
    public void unknown_id_leaves_unavailable() throws IOException {
        String activity = read(ACTIVITY);
        assertTrue(activity.contains("hasCamera("));
        assertTrue(activity.contains("RESULT_UNAVAILABLE"));
    }

    @Test
    public void critical_open_error_leaves_unavailable() throws IOException {
        // An error raised after binding (camera disabled by policy, stream
        // configuration refused) reaches the card, not a black screen.
        String bind = body(ACTIVITY, "private void bind(");
        assertTrue(bind.contains("getCameraState()"));
        assertTrue(bind.contains("ErrorType.CRITICAL"));
        assertTrue(bind.contains("unavailable("));
    }

    @Test
    public void manifest_declares_the_screen_not_exported() throws IOException {
        String manifest = read(MANIFEST);
        int at = manifest.indexOf(".CameraPreviewActivity\"");
        assertTrue(".CameraPreviewActivity declared", at >= 0);
        String element = manifest.substring(at, manifest.indexOf("/>", at));
        assertTrue(element.contains("android:exported=\"false\""));
    }
}
