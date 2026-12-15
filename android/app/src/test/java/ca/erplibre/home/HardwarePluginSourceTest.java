package ca.erplibre.home;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on HardwarePlugin and HardwareReader, whose lifecycle hooks
 * and camera callbacks need a Capacitor bridge and a device to run. The
 * lifecycle never switches the torch; the torch event carries the level
 * Android reports; the hold vibration ends at its stop, its native cap,
 * the pause and the destruction, and a stop without a hold does nothing;
 * every class newer than minSdk stays in the reader.
 */
public class HardwarePluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/HardwarePlugin.java");

    private static final Path READER =
        Paths.get("src/main/java/ca/erplibre/home/HardwareReader.java");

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

    @Test
    public void pause_destroy_and_stop_never_switch_the_torch() throws IOException {
        for (String sig : new String[] {"protected void handleOnPause()",
                "protected void handleOnDestroy()", "public void stopTorchWatch(PluginCall call)"}) {
            String b = body(PLUGIN, sig);
            assertFalse(sig, b.contains("setTorchMode"));
            assertFalse(sig, b.contains("turnOnTorchWithStrengthLevel"));
        }
    }

    @Test
    public void resume_registers_again_only_for_owners() throws IOException {
        String resume = body(PLUGIN, "protected void handleOnResume()");
        assertTrue(resume.contains("torchOwners.isEmpty()"));
        assertTrue(resume.contains("audioOwners.isEmpty()"));
    }

    @Test
    public void set_torch_rejects_torch_unavailable() throws IOException {
        String set = body(PLUGIN, "public void setTorch(PluginCall call)");
        assertTrue(set.contains("\"torch_unavailable\""));
        assertTrue(set.contains("\"no_flash\""));
    }

    @Test
    public void newer_apis_stay_in_the_reader() throws IOException {
        String reader = read(READER);
        assertTrue(reader.contains("SDK_INT >= 33"));
        assertTrue(reader.contains("turnOnTorchWithStrengthLevel"));
        assertTrue(reader.contains("getTorchStrengthLevel"));
        String plugin = read(PLUGIN);
        for (String name : new String[] {"VibratorManager", "VibrationEffect", "turnOnTorchWithStrengthLevel",
                "getTorchStrengthLevel", "TorchCallback"}) {
            assertFalse(name, plugin.contains(name));
        }
    }

    @Test
    public void torch_event_carries_the_real_level() throws IOException {
        String level = body(READER, "static Integer torchLevel(");
        assertTrue(level.contains("SDK_INT >= 33"));
        assertTrue(level.contains("strengthAdjustable("));
        assertTrue(level.contains("getTorchStrengthLevel("));
        assertTrue(level.contains("return null"));
        String reader = read(READER);
        assertTrue(reader.contains("onTorchStrengthLevelChanged("));
        // The callback is an anonymous class, its members one indent deeper.
        int at = reader.indexOf("onTorchModeChanged(");
        assertTrue("onTorchModeChanged exists", at >= 0);
        String modeChanged = reader.substring(at, reader.indexOf("\n            }", at));
        assertTrue(modeChanged.contains("torchLevel("));
        assertTrue(modeChanged.contains("lastOn = enabled"));
        // A strength event after the torch went off must not report it on.
        int st = reader.indexOf("public void onTorchStrengthLevelChanged(");
        assertTrue("onTorchStrengthLevelChanged exists", st >= 0);
        String strength = reader.substring(st, reader.indexOf("\n            }", st));
        assertTrue(strength.contains("if (!lastOn) return;"));
        int un = reader.indexOf("public void onTorchModeUnavailable(");
        assertTrue("onTorchModeUnavailable exists", un >= 0);
        String unavailable = reader.substring(un, reader.indexOf("\n            }", un));
        assertTrue(unavailable.contains("lastOn = false"));
        assertTrue(read(PLUGIN).contains("HardwareReader.torchCallback("));
    }

    @Test
    public void hold_arms_a_native_cap_at_each_start() throws IOException {
        String start = body(PLUGIN, "public void startVibration(PluginCall call)");
        assertTrue(start.contains("HardwareReader.vibrateHold("));
        assertTrue(start.contains("handler.removeCallbacks(holdCap)"));
        assertTrue(start.contains("handler.postDelayed(holdCap, HardwareMath.HOLD_MAX_MS)"));
        assertTrue(start.contains("if (paused)"));
        assertTrue(start.indexOf("if (paused)") < start.indexOf("HardwareReader.vibrateHold("));
        assertTrue(read(PLUGIN).contains("private final Runnable holdCap = this::endHold;"));
    }

    @Test
    public void stop_without_a_hold_does_nothing() throws IOException {
        String stop = body(PLUGIN, "public void stopVibration(PluginCall call)");
        assertTrue(stop.contains("endHold()"));
        String end = body(PLUGIN, "private synchronized void endHold()");
        assertTrue(end.contains("if (!holding) return;"));
        assertTrue(end.indexOf("if (!holding) return;") < end.indexOf("HardwareReader.cancelVibration("));
        assertTrue(end.contains("handler.removeCallbacks(holdCap)"));
    }

    @Test
    public void pause_and_destroy_end_the_hold() throws IOException {
        assertTrue(body(PLUGIN, "protected void handleOnPause()").contains("endHold()"));
        assertTrue(body(PLUGIN, "protected void handleOnDestroy()").contains("endHold()"));
    }

    @Test
    public void pulse_and_pattern_drop_the_hold_they_replace() throws IOException {
        assertTrue(body(PLUGIN, "public void vibrate(PluginCall call)").contains("forgetHold()"));
        assertTrue(body(PLUGIN, "public void vibratePattern(PluginCall call)").contains("forgetHold()"));
        String forget = body(PLUGIN, "private synchronized void forgetHold()");
        assertTrue(forget.contains("holding = false"));
        assertTrue(forget.contains("handler.removeCallbacks(holdCap)"));
        assertFalse(forget.contains("cancelVibration("));
    }

    @Test
    public void waveform_guards_api_26_and_falls_back_to_the_legacy_repeat() throws IOException {
        String wave = body(READER, "private static boolean waveform(");
        assertTrue(wave.contains("SDK_INT >= 26"));
        assertTrue(wave.contains("VibrationEffect.createWaveform(timings, amplitudes, repeat)"));
        assertTrue(wave.contains("v.vibrate(timings, repeat)"));
        assertTrue(body(READER, "static boolean vibrateHold(").contains("HardwareMath.HOLD_REPEAT"));
        assertTrue(body(READER, "static boolean vibratePattern(").contains("HardwareMath.NO_REPEAT"));
        assertTrue(body(READER, "static void cancelVibration(").contains("v.cancel()"));
    }

    @Test
    public void manifest_declares_vibrate() throws IOException {
        assertTrue(read(MANIFEST).contains("android.permission.VIBRATE"));
    }
}
