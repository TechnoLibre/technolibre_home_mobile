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
 * every class newer than minSdk stays in the reader. The device sheet
 * reads through DeviceInfoReader: hidden classes only by reflection under
 * catch (Throwable), system properties only from the whitelist, the
 * getprop fallback bounded and filtered as it is read. The developer
 * options opener rejects no_settings when no screen takes its intent.
 */
public class HardwarePluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/HardwarePlugin.java");

    private static final Path READER =
        Paths.get("src/main/java/ca/erplibre/home/HardwareReader.java");

    private static final Path MANIFEST = Paths.get("src/main/AndroidManifest.xml");

    private static final Path INFO =
        Paths.get("src/main/java/ca/erplibre/home/DeviceInfoReader.java");

    /** The TS bridge, from the module directory. */
    private static final Path BRIDGE = Paths.get("../../src/plugins/hardwarePlugin.ts");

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

    // ── Device sheet ─────────────────────────────────────────────────────────

    @Test
    public void device_sheet_methods_read_through_the_info_reader() throws IOException {
        String[][] methods = {
            {"public void getDisplay(PluginCall call)", "DeviceInfoReader.display("},
            {"public void getBatteryHardware(PluginCall call)", "DeviceInfoReader.batteryHardware("},
            {"public void getChip(PluginCall call)", "DeviceInfoReader.chip("},
            {"public void getMemory(PluginCall call)", "DeviceInfoReader.memory("},
            {"public void getBootState(PluginCall call)", "DeviceInfoReader.bootState("},
        };
        for (String[] m : methods) {
            String b = body(PLUGIN, m[0]);
            assertTrue(m[0], b.contains(m[1]));
            assertTrue(m[0], b.contains("resolveRead("));
        }
        String resolve = body(PLUGIN, "private static void resolveRead(");
        assertTrue(resolve.contains("catch (RuntimeException e)"));
        assertTrue(resolve.contains("ret == null"));
        assertTrue(resolve.contains("\"read_failed\""));
    }

    @Test
    public void hidden_classes_stay_out_of_the_plugin() throws IOException {
        String plugin = read(PLUGIN);
        for (String name : new String[] {"PowerProfile", "SystemProperties", "DisplayCutout",
                "ProcessBuilder", "advertisedMem", "SOC_MODEL"}) {
            assertFalse(name, plugin.contains(name));
        }
    }

    @Test
    public void reflection_never_throws_out_of_the_reader() throws IOException {
        String profile = body(INFO, "private static Double powerProfileCapacity(");
        assertTrue(profile.contains("com.android.internal.os.PowerProfile"));
        assertTrue(profile.contains("getBatteryCapacity"));
        assertTrue(profile.contains("catch (Throwable t)"));
        String get = body(INFO, "private static Method propGet()");
        assertTrue(get.contains("android.os.SystemProperties"));
        assertTrue(get.contains("catch (Throwable t)"));
        String props = body(INFO, "static synchronized Props bootProps()");
        assertTrue(props.contains("catch (Throwable t)"));
    }

    @Test
    public void properties_are_read_key_by_key_from_the_whitelist() throws IOException {
        String props = body(INFO, "static synchronized Props bootProps()");
        assertTrue(props.contains("for (String key : HardwareMath.BOOT_PROPS)"));
        assertTrue(props.contains("get.invoke(null, key)"));
        assertTrue(props.contains("HardwareMath.cacheable(key)"));
        assertTrue(props.indexOf("get.invoke(") < props.indexOf("getpropDump()"));
    }

    @Test
    public void getprop_fallback_is_bounded_filtered_and_never_logged() throws IOException {
        String dump = body(INFO, "private static Map<String, String> getpropDump()");
        assertTrue(dump.contains("new ProcessBuilder(\"/system/bin/getprop\")"));
        assertTrue(dump.contains("handler.postDelayed(kill, GETPROP_TIMEOUT_MS)"));
        assertTrue(dump.contains("Runnable kill = process::destroy"));
        assertTrue(dump.contains("handler.removeCallbacks(kill)"));
        assertTrue(dump.contains("HardwareMath.getpropEntry(line)"));
        // Process.waitFor(long, TimeUnit) is API 26, above minSdk.
        assertFalse(dump.contains("TimeUnit"));
        String info = read(INFO);
        assertFalse(info.contains("Log."));
        assertFalse(info.contains("System.out"));
    }

    @Test
    public void reader_skips_the_files_apps_must_not_read() throws IOException {
        // As string literals: the comments may name them.
        String info = read(INFO);
        assertFalse(info.contains("\"/proc/version"));
        assertFalse(info.contains("\"/sys/class/power_supply"));
        assertFalse(info.contains("\"/proc/device-tree"));
        assertTrue(info.contains("\"/proc/cpuinfo\""));
    }

    @Test
    public void newer_display_battery_chip_memory_apis_are_guarded() throws IOException {
        String display = body(INFO, "static JSObject display(");
        assertTrue(display.contains("SDK_INT >= 26 ? Boolean.valueOf(d.isWideColorGamut())"));
        assertTrue(display.contains("SDK_INT >= 29 ? cutout(d)"));
        assertTrue(display.contains("SDK_INT >= 31 ? Boolean.valueOf(d.getRoundedCorner("));
        assertTrue(display.contains("DisplayManager"));
        assertFalse(display.contains("getDefaultDisplay"));
        assertTrue(body(INFO, "private static int[] hdrTypes(").contains("SDK_INT >= 34"));
        String battery = body(INFO, "static JSObject batteryHardware(");
        int guard = battery.indexOf("SDK_INT >= 34");
        assertTrue(guard >= 0 && guard < battery.indexOf("EXTRA_CYCLE_COUNT"));
        String chip = body(INFO, "static JSObject chip(");
        guard = chip.indexOf("SDK_INT >= 31");
        assertTrue(guard >= 0 && guard < chip.indexOf("Build.SOC_MODEL"));
        String memory = body(INFO, "static JSObject memory(");
        guard = memory.indexOf("SDK_INT >= 34");
        assertTrue(guard >= 0 && guard < memory.indexOf("advertisedMem"));
    }

    @Test
    public void absent_battery_extras_stay_null_and_thresholds_come_from_native() throws IOException {
        String battery = body(INFO, "static JSObject batteryHardware(");
        assertTrue(battery.contains("b.hasExtra(BatteryManager.EXTRA_HEALTH)"));
        assertTrue(battery.contains("ret.put(\"cycleCountReadable\", Build.VERSION.SDK_INT >= 34)"));
        assertTrue(battery.contains("ret.put(\"estimateMinLevelPct\", HardwareMath.ESTIMATE_MIN_LEVEL_PCT)"));
        String bridge = read(BRIDGE);
        assertTrue(bridge.contains("cycleCountReadable: boolean;"));
        assertTrue(bridge.contains("estimateMinLevelPct: number;"));
    }

    @Test
    public void diagonal_divides_the_mode_size_when_there_is_one() throws IOException {
        String display = body(INFO, "static JSObject display(");
        assertTrue(display.contains("nativeW == null ? m.widthPixels"));
        assertTrue(display.contains("HardwareMath.diagonalInches(diagW, diagH, m.xdpi, m.ydpi)"));
    }

    @Test
    public void getprop_values_are_kept_and_the_chip_reuses_them() throws IOException {
        String props = body(INFO, "static synchronized Props bootProps()");
        int dump = props.indexOf("getpropDump()");
        assertTrue(dump >= 0 && dump < props.indexOf("RO_CACHE.put(key, v)", dump));
        assertTrue(body(INFO, "static synchronized String roProp(").contains("RO_CACHE.containsKey(key)"));
        String chip = body(INFO, "static JSObject chip(");
        assertTrue(chip.contains("roProp(\"ro.board.platform\")"));
        assertFalse(chip.contains("bootProps()"));
    }

    @Test
    public void bridge_names_every_whitelisted_property() throws IOException {
        String bridge = read(BRIDGE);
        for (String key : HardwareMath.BOOT_PROPS) {
            assertTrue(key, bridge.contains("\"" + key + "\""));
        }
    }

    @Test
    public void developer_settings_reject_no_settings_when_no_screen_opens() throws IOException {
        String b = body(PLUGIN, "public void openDeveloperSettings(PluginCall call)");
        assertTrue(b.contains("Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS"));
        assertTrue(b.contains("catch (ActivityNotFoundException e)"));
        assertTrue(b.contains("call.reject(\"no_settings\", \"no_settings\")"));
        assertTrue(read(BRIDGE).contains("openDeveloperSettings(): Promise<void>;"));
    }

    // ── Screen settings ──────────────────────────────────────────────────────

    private static final Path SCREEN =
        Paths.get("src/main/java/ca/erplibre/home/ScreenSettings.java");

    @Test
    public void screen_settings_read_and_write_through_their_class() throws IOException {
        String get = body(PLUGIN, "public void getScreenSettings(PluginCall call)");
        assertTrue(get.contains("resolveRead("));
        assertTrue(get.contains("ScreenSettings.read("));
        String set = body(PLUGIN, "public void setScreenBrightness(PluginCall call)");
        assertTrue(set.contains("HardwareMath.clampBrightness("));
        // The write's top is the slider's: the current level on a wider scale
        assertTrue(set.contains("HardwareMath.brightnessCeiling(ScreenSettings.brightness("));
        assertTrue(set.contains("\"missing_value\""));
        assertTrue(set.contains("ScreenSettings.write("));
        String write = body(SCREEN, "static String write(");
        int check = write.indexOf("Settings.System.canWrite(ctx)");
        assertTrue(check >= 0 && check < write.indexOf("putInt("));
        assertTrue(write.contains("\"no_permission\""));
        assertTrue(write.contains("catch (RuntimeException e)"));
        // The mode first: a manual level written under the automatic mode would be overridden
        assertTrue(write.indexOf("SCREEN_BRIGHTNESS_MODE") < write.indexOf("Settings.System.SCREEN_BRIGHTNESS, value"));
    }

    @Test
    public void screen_reads_never_throw() throws IOException {
        String sysInt = body(SCREEN, "private static Integer systemInt(");
        assertTrue(sysInt.contains("catch (Settings.SettingNotFoundException | RuntimeException e)"));
        assertTrue(body(PLUGIN, "private void emitScreen()").contains("catch (RuntimeException e)"));
    }

    @Test
    public void write_settings_screen_rejects_no_settings_when_none_opens() throws IOException {
        String open = body(PLUGIN, "public void openWriteSettings(PluginCall call)");
        assertTrue(open.contains("Settings.ACTION_MANAGE_WRITE_SETTINGS"));
        assertTrue(open.contains("\"package:\" + getContext().getPackageName()"));
        assertTrue(open.contains("call.reject(\"no_settings\", \"no_settings\")"));
        assertTrue(read(MANIFEST).contains("android.permission.WRITE_SETTINGS"));
    }

    @Test
    public void screen_watch_follows_owners_pause_resume_and_destroy() throws IOException {
        assertTrue(body(PLUGIN, "public void startScreenWatch(PluginCall call)").contains("screenOwners.add(owner) && !paused"));
        assertTrue(body(PLUGIN, "public void stopScreenWatch(PluginCall call)").contains("screenOwners.remove(owner)"));
        assertTrue(body(PLUGIN, "protected void handleOnPause()").contains("unregisterScreen()"));
        assertTrue(body(PLUGIN, "protected void handleOnResume()").contains("screenOwners.isEmpty()"));
        String destroy = body(PLUGIN, "protected void handleOnDestroy()");
        assertTrue(destroy.contains("screenOwners.clear()"));
        assertTrue(destroy.contains("unregisterScreen()"));
        String stop = body(SCREEN, "        void stop()");
        for (String call : new String[] {"unregisterContentObserver", "unregisterDisplayListener",
                "unregisterComponentCallbacks", "unregisterListener(lightListener)", "removeCallbacks(flushLight)"}) {
            assertTrue(call, stop.contains(call));
        }
    }

    @Test
    public void bridge_declares_the_screen_api() throws IOException {
        String bridge = read(BRIDGE);
        for (String s : new String[] {"getScreenSettings(): Promise<ScreenSettings>;",
                "setScreenBrightness(o: { value?: number; auto?: boolean }): Promise<void>;",
                "openWriteSettings(): Promise<void>;", "startScreenWatch(o: { owner: string }): Promise<void>;",
                "stopScreenWatch(o: { owner: string }): Promise<void>;", "\"screenSettings\"", "\"ambientLight\"",
                "canWrite: boolean;", "lightSensor: boolean;"}) {
            assertTrue(s, bridge.contains(s));
        }
    }

    // ── Sound settings ───────────────────────────────────────────────────────

    private static final Path SOUND =
        Paths.get("src/main/java/ca/erplibre/home/SoundSettings.java");

    @Test
    public void sound_settings_read_and_write_through_their_class() throws IOException {
        String get = body(PLUGIN, "public void getSoundSettings(PluginCall call)");
        assertTrue(get.contains("resolveRead("));
        assertTrue(get.contains("SoundSettings.read("));
        String vol = body(PLUGIN, "public void setStreamVolume(PluginCall call)");
        assertTrue(vol.contains("HardwareMath.streamOf("));
        assertTrue(vol.contains("\"unknown_stream\""));
        assertTrue(vol.contains("SoundSettings.setVolume("));
        assertTrue(body(PLUGIN, "public void setRingerMode(PluginCall call)").contains("HardwareMath.ringerModeValue("));
        assertTrue(body(PLUGIN, "public void setMicrophoneMute(PluginCall call)").contains("instanceof Boolean"));
    }

    @Test
    public void sound_writes_turn_a_dnd_refusal_into_a_code() throws IOException {
        String vol = body(SOUND, "static String setVolume(");
        // Flag 0: no volume panel and no sound over the page
        assertTrue(vol.contains("am.setStreamVolume(stream, value, 0)"));
        assertTrue(vol.contains("HardwareMath.clampVolume("));
        for (String sig : new String[] {"static String setVolume(", "static String setRingerMode("}) {
            String b = body(SOUND, sig);
            assertTrue(sig, b.contains("catch (SecurityException e)"));
            assertTrue(sig, b.contains("return \"dnd_denied\""));
            assertTrue(sig, b.indexOf("SecurityException") < b.indexOf("RuntimeException"));
        }
        String mic = body(SOUND, "static String setMicMute(");
        assertTrue(mic.contains("am.isMicrophoneMute() == mute ? null : \"not_applied\""));
        // A write Android drops in silence reads back unchanged
        int write = vol.indexOf("am.setStreamVolume(");
        assertTrue(vol.indexOf("am.getStreamVolume(stream)") < write);
        assertTrue(vol.lastIndexOf("am.getStreamVolume(stream)") > write);
        assertTrue(vol.contains("HardwareMath.volumeApplied(before, after, value) ? null : \"not_applied\""));
    }

    @Test
    public void sound_reads_never_throw_and_keep_newer_apis_behind_sdk_checks() throws IOException {
        assertTrue(body(SOUND, "private static Integer safeInt(").contains("catch (RuntimeException e)"));
        assertTrue(body(SOUND, "private static Boolean safeBool(").contains("catch (RuntimeException e)"));
        String min = body(SOUND, "private static Integer minVolume(");
        assertTrue(min.indexOf("Build.VERSION_CODES.P") < min.indexOf("getStreamMinVolume"));
        String emit = body(PLUGIN, "private void emitSound()");
        assertTrue(emit.contains("catch (RuntimeException e)"));
        assertTrue(emit.contains("if (ev != null)"));
        assertTrue(read(MANIFEST).contains("android.permission.ACCESS_NOTIFICATION_POLICY"));
        assertTrue(read(MANIFEST).contains("android.permission.MODIFY_AUDIO_SETTINGS"));
    }

    @Test
    public void sound_watch_follows_owners_pause_resume_and_destroy() throws IOException {
        assertTrue(body(PLUGIN, "public void startSoundWatch(PluginCall call)").contains("soundOwners.add(owner) && !paused"));
        assertTrue(body(PLUGIN, "public void stopSoundWatch(PluginCall call)").contains("soundOwners.remove(owner)"));
        assertTrue(body(PLUGIN, "protected void handleOnPause()").contains("unregisterSound()"));
        assertTrue(body(PLUGIN, "protected void handleOnResume()").contains("soundOwners.isEmpty()"));
        String destroy = body(PLUGIN, "protected void handleOnDestroy()");
        assertTrue(destroy.contains("soundOwners.clear()"));
        assertTrue(destroy.contains("unregisterSound()"));
        String watch = body(SOUND, "        void start()");
        for (String action : new String[] {"VOLUME_CHANGED", "STREAM_MUTE_CHANGED", "RINGER_MODE_CHANGED_ACTION",
                "ACTION_INTERRUPTION_FILTER_CHANGED", "ACTION_NOTIFICATION_POLICY_ACCESS_GRANTED_CHANGED",
                "MIC_MUTE_CHANGED", "Context.RECEIVER_NOT_EXPORTED", "unregisterReceiver(receiver)",
                "removeCallbacks(settle)"}) {
            assertTrue(action, watch.contains(action));
        }
    }

    @Test
    public void dnd_access_screen_rejects_no_settings_when_none_opens() throws IOException {
        String open = body(PLUGIN, "public void openDndAccessSettings(PluginCall call)");
        assertTrue(open.contains("Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS"));
        assertTrue(open.contains("call.reject(\"no_settings\", \"no_settings\")"));
    }

    @Test
    public void bridge_declares_the_sound_api() throws IOException {
        String bridge = read(BRIDGE);
        for (String s : new String[] {"getSoundSettings(): Promise<SoundSettings>;",
                "setStreamVolume(o: { stream: SoundStreamKey; value: number }): Promise<void>;",
                "setRingerMode(o: { mode: RingerMode }): Promise<void>;",
                "setMicrophoneMute(o: { muted: boolean }): Promise<void>;",
                "openDndAccessSettings(): Promise<void>;", "startSoundWatch(o: { owner: string }): Promise<void>;",
                "stopSoundWatch(o: { owner: string }): Promise<void>;", "\"soundSettings\"",
                "dndAccess: boolean | null;", "micMuted: boolean | null;"}) {
            assertTrue(s, bridge.contains(s));
        }
    }

    // ── Microphones ──────────────────────────────────────────────────────────

    private static final Path MICS =
        Paths.get("src/main/java/ca/erplibre/home/Microphones.java");

    private static final Path METER =
        Paths.get("src/main/java/ca/erplibre/home/MicMeter.java");

    @Test
    public void microphones_read_through_their_class_with_microphone_info_kept_apart() throws IOException {
        String list = body(PLUGIN, "public void listMicrophones(PluginCall call)");
        assertTrue(list.contains("resolveRead("));
        assertTrue(list.contains("Microphones.list("));
        String mics = read(MICS);
        // MicrophoneInfo (API 28) is named inside Api28 only, which runs behind the SDK_INT check
        int api28 = mics.indexOf("static final class Api28");
        assertTrue(api28 > 0);
        assertFalse(mics.substring(mics.indexOf("final class Microphones"), api28).contains("MicrophoneInfo m"));
        String l = body(MICS, "static JSObject list(AudioManager am)");
        assertTrue(l.indexOf("Build.VERSION_CODES.P") < l.indexOf("Api28.microphones("));
        assertTrue(l.contains("fromDevices(inputs)"));
        String get = body(MICS, "static List<Entry> microphones(");
        assertTrue(get.contains("catch (IOException | RuntimeException e)"));
        assertTrue(body(MICS, "private static List<Entry> fromDevices(").contains("HardwareMath.isMicInput("));
        assertFalse(read(PLUGIN).contains("MicrophoneInfo"));
    }

    @Test
    public void mic_meter_asks_nothing_itself_and_runs_one_at_a_time() throws IOException {
        assertTrue(read(PLUGIN).contains("@Permission(alias = HardwarePlugin.MICROPHONE, strings = { Manifest.permission.RECORD_AUDIO })"));
        String start = body(PLUGIN, "public void startMicMeter(PluginCall call)");
        assertTrue(start.contains("getPermissionState(MICROPHONE) != PermissionState.GRANTED"));
        assertTrue(start.contains("\"mic_denied\""));
        assertFalse(start.contains("requestPermissionForAlias"));
        assertTrue(start.contains("\"unknown_device\""));
        assertTrue(start.contains("\"paused\""));
        assertTrue(start.contains("\"unavailable\""));
        // The previous meter is stopped, and waited for outside the lock, before the next opens
        assertTrue(start.indexOf("previous.stopAndWait(METER_HANDOVER_MS)") < start.indexOf("MicMeter.open("));
        // The page stops a test before the next: the stop waits for the recorder too
        String stop = body(PLUGIN, "public void stopMicMeter(PluginCall call)");
        assertTrue(stop.contains("takeMeter()"));
        int wait = stop.indexOf("previous.stopAndWait(METER_HANDOVER_MS)");
        assertTrue(wait >= 0 && wait < stop.indexOf("call.resolve()"));
        assertTrue(start.contains("takeMeter()"));
        assertTrue(body(PLUGIN, "protected void handleOnPause()").contains("stopMeter()"));
        assertTrue(body(PLUGIN, "protected void handleOnDestroy()").contains("stopMeter()"));
        assertTrue(read(MANIFEST).contains("android.permission.RECORD_AUDIO"));
    }

    @Test
    public void mic_meter_releases_its_recorder_on_its_own_thread_and_ends_by_itself() throws IOException {
        String loop = body(METER, "private void loop(Listener listener)");
        assertTrue(loop.contains("HardwareMath.levels(buf, n)"));
        assertTrue(loop.contains("\"read_failed\""));
        assertTrue(loop.contains("\"time_limit\""));
        assertTrue(loop.indexOf("record.release()") > loop.indexOf("while (running)"));
        assertTrue(body(METER, "    void stop()").contains("running = false"));
        assertFalse(body(METER, "    void stop()").contains("release"));
        String open = body(METER, "static MicMeter open(AudioDeviceInfo device)");
        assertTrue(open.contains("AudioRecord.STATE_INITIALIZED"));
        assertTrue(open.contains("setPreferredDevice(device)"));
        assertTrue(open.contains("catch (RuntimeException e)"));
    }

    @Test
    public void bridge_declares_the_microphone_api() throws IOException {
        String bridge = read(BRIDGE);
        for (String s : new String[] {"listMicrophones(): Promise<MicrophonesResult>;",
                "startMicMeter(o: { deviceId?: number }): Promise<MicMeterStart>;",
                "stopMicMeter(): Promise<void>;", "\"micLevel\"", "\"micMeterEnded\"",
                "routedDeviceId: number | null;", "deviceId: number | null;"}) {
            assertTrue(s, bridge.contains(s));
        }
    }

    // ── Buttons ──────────────────────────────────────────────────────────────

    private static final Path BUTTONS =
        Paths.get("src/main/java/ca/erplibre/home/Buttons.java");

    private static final Path KEY_TEST =
        Paths.get("src/main/java/ca/erplibre/home/KeyTest.java");

    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/MainActivity.java");

    @Test
    public void buttons_read_through_their_class_with_newer_calls_guarded() throws IOException {
        String get = body(PLUGIN, "public void getButtons(PluginCall call)");
        assertTrue(get.contains("resolveRead("));
        assertTrue(get.contains("Buttons.read("));
        String read = body(BUTTONS, "static JSObject read(Context ctx)");
        assertTrue(read.contains("KeyCharacterMap.deviceHasKeys(codes)"));
        String devices = body(BUTTONS, "private static JSArray devices(");
        assertTrue(devices.contains("d.isVirtual()"));
        assertTrue(devices.contains("catch (RuntimeException e)"));
        // isExternal is public from API 29 only
        String device = body(BUTTONS, "private static JSObject device(");
        assertTrue(device.indexOf("Build.VERSION_CODES.Q") < device.indexOf("d.isExternal()"));
    }

    @Test
    public void activity_hands_keys_to_the_test_without_consuming_them() throws IOException {
        String dispatch = body(ACTIVITY, "public boolean dispatchKeyEvent(KeyEvent event)");
        assertTrue(dispatch.contains("KeyTest.active()"));
        assertTrue(dispatch.indexOf("KeyTest.offer(") < dispatch.indexOf("return super.dispatchKeyEvent(event);"));
        assertFalse(dispatch.contains("return true"));
        assertFalse(dispatch.contains("return false"));
    }

    @Test
    public void key_test_relays_through_the_filter_and_reads_the_power_key_from_the_screen() throws IOException {
        String key = body(KEY_TEST, "private void key(int keyCode, int action, int repeat, boolean printing)");
        assertTrue(key.contains("HardwareMath.relayKey(keyCode, printing)"));
        String start = body(KEY_TEST, "synchronized void start()");
        assertTrue(start.contains("Intent.ACTION_SCREEN_OFF"));
        assertTrue(start.contains("Intent.ACTION_SCREEN_ON"));
        assertTrue(start.contains("HardwareMath.KEY_TEST_MAX_MS"));
        assertTrue(start.contains("Context.RECEIVER_NOT_EXPORTED"));
        String stop = body(KEY_TEST, "synchronized void stop()");
        assertTrue(stop.contains("running = null"));
        assertTrue(stop.contains("unregisterReceiver(receiver)"));
        assertTrue(body(KEY_TEST, "private void timeLimit()").contains("\"time_limit\""));
    }

    @Test
    public void key_test_survives_the_pause_and_ends_at_its_stop_and_the_destruction() throws IOException {
        assertFalse(body(PLUGIN, "protected void handleOnPause()").contains("stopKeys()"));
        assertTrue(body(PLUGIN, "protected void handleOnDestroy()").contains("stopKeys()"));
        assertTrue(body(PLUGIN, "public void stopKeyTest(PluginCall call)").contains("stopKeys()"));
        // A start replaces the running test
        String start = body(PLUGIN, "public void startKeyTest(PluginCall call)");
        assertTrue(start.indexOf("stopKeys()") < start.indexOf("new KeyTest("));
    }

    @Test
    public void bridge_declares_the_button_api() throws IOException {
        String bridge = read(BRIDGE);
        for (String s : new String[] {"getButtons(): Promise<ButtonsResult>;",
                "startKeyTest(): Promise<KeyTestStart>;", "stopKeyTest(): Promise<void>;",
                "\"keyPress\"", "\"screenPower\"", "\"keyTestEnded\""}) {
            assertTrue(s, bridge.contains(s));
        }
        // The catalog of the bridge follows the native one, in its order
        StringBuilder names = new StringBuilder();
        for (Object[] k : HardwareMath.BUTTON_KEYS) {
            if (names.length() > 0) names.append(", ");
            names.append('"').append(k[0]).append('"');
        }
        assertTrue(bridge.replaceAll("\\s+", " ").contains("BUTTON_KEYS = [ " + names + ", ] as const"));
    }

    // ── USB port ─────────────────────────────────────────────────────────────

    private static final Path USB_PORT =
        Paths.get("src/main/java/ca/erplibre/home/UsbPort.java");

    @Test
    public void usb_port_reads_through_its_class_each_part_alone() throws IOException {
        String get = body(PLUGIN, "public void getUsbPort(PluginCall call)");
        assertTrue(get.contains("resolveRead("));
        assertTrue(get.contains("UsbPort.read("));
        String power = body(USB_PORT, "private static void power(Context ctx, JSObject ret)");
        assertTrue(power.contains("int now = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW);"));
        // The status, read first, tells a current in mA from one in µA
        assertTrue(power.contains("HardwareMath.currentUa(now, status)"));
        assertTrue(power.indexOf("status = HardwareMath.batteryStatus(") < power.indexOf("HardwareMath.currentUa("));
        assertTrue(power.contains("catch (RuntimeException e)"));
        assertTrue(body(USB_PORT, "private static void debugging(").contains("Settings.Global.ADB_ENABLED"));
        // The flag is named from API 33, where the constant appears
        String data = body(USB_PORT, "private static JSObject data(Context ctx)");
        assertTrue(data.indexOf("SDK_INT >= 33") < data.indexOf("Context.RECEIVER_NOT_EXPORTED"));
        assertTrue(data.contains("if (s == null) return null;"));
        assertTrue(read(USB_PORT).contains("\"android.hardware.usb.action.USB_STATE\""));
        assertTrue(body(USB_PORT, "private static JSArray devices(UsbManager usb)").contains("catch (RuntimeException e)"));
    }

    @Test
    public void usb_port_reads_the_average_current_through_currentUa() throws IOException {
        String power = body(USB_PORT, "private static void power(Context ctx, JSObject ret)");
        // The average current takes the same mA rule as the instant one, and
        // each flag is computed from the very raw value its current came from
        assertTrue(power.contains("int average = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE);"));
        assertTrue(power.contains("HardwareMath.currentUa(average, status)"));
        assertTrue(power.contains("HardwareMath.currentScaled(average, status)"));
        assertTrue(power.contains("HardwareMath.currentScaled(now, status)"));
        assertTrue(power.contains("\"currentAverageUa\""));
        assertTrue(power.contains("\"currentScaled\""));
        assertTrue(power.contains("\"currentAverageScaled\""));
    }

    @Test
    public void usb_port_reads_no_serial_number() throws IOException {
        String src = read(USB_PORT);
        assertFalse(src.contains("getSerialNumber"));
        assertFalse(src.contains("getSerial("));
        assertFalse(src.contains("getDeviceName"));
    }

    @Test
    public void bridge_declares_the_usb_api() throws IOException {
        String bridge = read(BRIDGE);
        assertTrue(bridge.contains("getUsbPort(): Promise<UsbPortInfo>;"));
        String flat = bridge.replaceAll("\\s+", " ");
        // The catalogs of the bridge follow the native ones, in their order
        StringBuilder functions = new StringBuilder();
        for (String f : HardwareMath.USB_FUNCTIONS) {
            if (functions.length() > 0) functions.append(", ");
            functions.append('"').append(f).append('"');
        }
        assertTrue(flat.contains("USB_FUNCTIONS = [ " + functions + ", ] as const"));
        StringBuilder classes = new StringBuilder();
        for (Object[] c : HardwareMath.USB_CLASSES) {
            if (classes.length() > 0) classes.append(", ");
            classes.append('"').append(c[1]).append('"');
        }
        assertTrue(flat.contains("USB_CLASSES = [ " + classes + ", \"other\", ] as const"));
    }

    // ── Speaker test ─────────────────────────────────────────────────────────

    private static final Path SPEAKER_TEST =
        Paths.get("src/main/java/ca/erplibre/home/SpeakerTest.java");

    private static final Path SPEAKER_ROUTE =
        Paths.get("src/main/java/ca/erplibre/home/SpeakerRoute.java");

    @Test
    public void pause_and_destroy_stop_the_speaker_test() throws IOException {
        assertTrue(body(PLUGIN, "protected void handleOnPause()").contains("stopSpeaker("));
        assertTrue(body(PLUGIN, "protected void handleOnDestroy()").contains("stopSpeaker("));
    }

    @Test
    public void loopback_needs_the_microphone_and_a_free_meter() throws IOException {
        String loop = body(PLUGIN, "public void startLoopback(PluginCall call)");
        assertTrue(loop.contains("\"mic_denied\""));
        assertTrue(loop.contains("\"mic_busy\""));
    }

    @Test
    public void mic_meter_refuses_while_a_loopback_records() throws IOException {
        assertTrue(body(PLUGIN, "public void startMicMeter(PluginCall call)").contains("recording()"));
    }

    @Test
    public void speaker_test_keeps_nothing() throws IOException {
        String src = read(SPEAKER_TEST);
        assertTrue(src.contains("Arrays.fill("));
        for (String s : new String[] {"FileOutputStream", "new File(", "openFileOutput"}) {
            assertFalse(s, src.contains(s));
        }
    }

    @Test
    public void speaker_test_waits_on_the_head_before_any_stop() throws IOException {
        // stop() resets the playback head to 0, so a wait on the head after it never ends early
        String play = body(SPEAKER_TEST, "private String play(Listener listener)");
        assertTrue(play.contains("getPlaybackHeadPosition() < frames"));
        assertTrue(play.contains("new short[chunk]"));
        assertFalse(play.contains(".stop()"));
    }

    @Test
    public void earpiece_route_guards_api_31() throws IOException {
        String route = read(SPEAKER_ROUTE);
        assertTrue(route.contains("@RequiresApi(31)"));
        assertTrue(route.contains("Build.VERSION.SDK_INT >= 31"));
        assertFalse(read(PLUGIN).contains("setCommunicationDevice"));
    }

    // ── Immersive ────────────────────────────────────────────────────────────

    private static final Path IMMERSIVE =
        Paths.get("src/main/java/ca/erplibre/home/ImmersiveMode.java");

    @Test
    public void set_immersive_runs_on_the_ui_thread_through_the_compat_controller() throws IOException {
        String set = body(PLUGIN, "public void setImmersive(PluginCall call)");
        assertTrue(set.contains("runOnUiThread"));
        assertTrue(set.contains("ImmersiveMode.apply"));
        assertTrue(set.contains("\"missing_value\""));
        String mode = read(IMMERSIVE);
        assertTrue(mode.contains("WindowCompat.getInsetsController"));
        assertTrue(mode.contains("BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE"));
        assertTrue(mode.contains("hide(WindowInsetsCompat.Type.systemBars())"));
        assertTrue(mode.contains("show(WindowInsetsCompat.Type.systemBars())"));
    }
}
