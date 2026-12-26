package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.Test;

/**
 * Source check of NfcTransferPlugin, which needs a bridge, an activity and
 * the NFC service to run. A -PnoNfcTransfer build rejects every method but
 * getStatus with « removed »; reader mode reads NFC-A and B with no NDEF
 * check and is off while paused, never on for a sender; a file is
 * prepared, and a photo shrunk, off the main thread, the shrunk copy
 * replacing only the file still prepared; the storage grant of Android 7 to 9 is
 * asked before any contact; pausing stops new sender sessions and keeps
 * the sender in its slot, and a resume undoes only that stop, never arming
 * again; from Android 15 a resumed sender polls for no tag, through one
 * class of API 35 calls, and never while reader mode is on; a scheduler
 * expires idle sessions with no frame; a cancelled
 * sender stays in its slot until its receiver is told, a « different »
 * code included, and a replaced one reports nothing more; cancelSend
 * deletes the copies no sender in the slot holds; a PROBE
 * that lost the tag keeps the session's next contacts in short frames.
 * getState shows a receive session only while it is live; the receiver
 * honours the device check it is started with; a sender is reused only
 * with the device check and name it was armed with. Wi-Fi Direct is
 * offered only on a ready phone with the permission granted, read string
 * by string (the location alias lists FINE and COARSE). A share forwarded by
 * TransferShareActivity is kept once, from a fresh intent only, when its
 * content: URI, parsed again from its string, is under the sender's grant
 * and not of this app's own providers, and taken once; prepareSend checks
 * a shared URI's provider again.
 */
public class NfcTransferPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/nfctransfer/NfcTransferPlugin.java");
    private static final Path LINK = Paths.get("src/main/java/ca/erplibre/home/nfctransfer/IsoDepLink.java");

    private static String source() throws IOException {
        return read(PLUGIN);
    }

    private static String read(Path p) throws IOException {
        assertTrue(p.toAbsolutePath().toString(), Files.isRegularFile(p));
        return new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
    }

    /** The body, braces included, of the first method whose header contains {@code header}. */
    private static String body(String src, String header) {
        int at = src.indexOf(header);
        assertTrue(header, at >= 0);
        return block(src, src.indexOf('{', at));
    }

    private static String block(String src, int open) {
        int depth = 0;
        for (int i = open; i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(open, i + 1);
        }
        throw new AssertionError("unbalanced at " + open);
    }

    /** The arguments, parentheses included, of the call whose opening parenthesis is at open. */
    private static String call(String src, int open) {
        int depth = 0;
        for (int i = open; i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '(') depth++;
            if (c == ')' && --depth == 0) return src.substring(open, i + 1);
        }
        throw new AssertionError("unbalanced call at " + open);
    }

    private static void before(String where, String first, String then) {
        int a = where.indexOf(first);
        int b = where.indexOf(then);
        assertTrue(first + " in " + where, a >= 0);
        assertTrue(then + " in " + where, b >= 0);
        assertTrue(first + " before " + then, a < b);
    }

    @Test
    public void every_method_checks_the_build_flag() throws Exception {
        String src = source();
        Matcher m = Pattern.compile("@PluginMethod\\s+public void (\\w+)\\(PluginCall call\\)\\s*\\{").matcher(src);
        int methods = 0;
        while (m.find()) {
            methods++;
            String name = m.group(1);
            String body = block(src, m.end() - 1);
            if (name.equals("getStatus")) {
                assertTrue("getStatus says removed", body.contains("BuildConfig.NFC_TRANSFER"));
                continue;
            }
            String first = body.substring(1).trim();
            assertTrue(name + " starts with the removed guard: " + first,
                first.startsWith("if (removed(call)) return;"));
        }
        assertTrue("methods found: " + methods, methods >= 14);
        String guard = body(src, "private boolean removed(PluginCall call)");
        assertTrue(guard, guard.contains("!BuildConfig.NFC_TRANSFER"));
        assertTrue(guard, guard.contains("\"removed\""));
    }

    @Test
    public void reader_flags_and_presence() throws Exception {
        String src = source();
        assertTrue(src.contains("NfcAdapter.FLAG_READER_NFC_A"));
        assertTrue(src.contains("NfcAdapter.FLAG_READER_NFC_B"));
        assertTrue(src.contains("NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK"));
        String enable = body(src, "private void enableReader()");
        assertTrue(enable, enable.contains("NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY"));
        assertTrue(enable, enable.contains("TransferProtocol.PRESENCE_CHECK_MS"));
        assertTrue(enable, enable.contains("enableReaderMode("));
    }

    @Test
    public void pause_disables_reader() throws Exception {
        String src = source();
        assertTrue(body(src, "protected void handleOnPause()").contains("disableReader()"));
        assertTrue(body(src, "private void disableReader()").contains("disableReaderMode("));
        String resume = body(src, "protected void handleOnResume()");
        assertTrue(resume, resume.contains("if (receiving) enableReader();"));
    }

    @Test
    public void send_never_enables_reader() throws Exception {
        String src = source();
        String arm = body(src, "public void armSend(PluginCall call)");
        assertFalse(arm, arm.contains("enableReader"));
        assertFalse(arm, arm.contains("receiving = true"));
        assertEquals("one place turns reader mode on", 1, count(src, "enableReaderMode("));
    }

    @Test
    public void prepare_off_the_main_thread() throws Exception {
        String src = source();
        assertTrue(src.contains("private final ExecutorService copies"));
        String prepare = body(src, "public void prepareSend(PluginCall call)");
        assertTrue(prepare, prepare.contains("copies.execute("));
        assertFalse(prepare, prepare.contains("SendPrep.copy("));
    }

    @Test
    public void a_stalled_or_replaced_copy_holds_nothing() throws Exception {
        String src = source();
        // Each copy has its own thread: a provider that never answers blocks no later call.
        assertTrue(src.contains("Executors.newCachedThreadPool(r -> new Thread(r, \"nfc-transfer-copy\"))"));
        String prepareSend = body(src, "public void prepareSend(PluginCall call)");
        assertFalse(prepareSend, prepareSend.contains("prep.execute("));
        before(prepareSend, "ticket = newCopy();", "copies.execute(");
        String newCopy = body(src, "private static long newCopy()");
        before(newCopy, "copyStream = null;", "return ++copyTicket;");
        assertTrue(body(src, "public void cancelSend(PluginCall call)").contains("newCopy();"));
        String prepare = body(src, "private void prepare(PluginCall call, String text, long threshold, long ticket)");
        before(prepare, "new SendPrep.Watched(", "SendPrep.copy(watched,");
        before(prepare, "copyStream = watched;", "SendPrep.copy(watched,");
        before(prepare, "scheduleWithFixedDelay(watched::cutIfStalled", "SendPrep.copy(watched,");
        before(prepare, "SendPrep.copy(watched,", "watch.cancel(false);");
        // A copy replaced or cancelled meanwhile is dropped, never made the prepared file.
        before(prepare, "if (ticket != copyTicket) throw new Refusal(\"read_failed\");", "keepPrepared(f);");
        assertTrue(body(src, "private static Set<String> liveIds()").contains("copyId"));
    }

    @Test
    public void reduce_off_the_main_thread_and_only_for_the_file_still_prepared() throws Exception {
        String src = source();
        String reduce = body(src, "public void reduceImage(PluginCall call)");
        assertTrue(reduce, reduce.contains("prep.execute("));
        assertFalse(reduce, reduce.contains("ImageReducer.reduce("));
        String shrink = body(src, "private void shrink(PluginCall call, String sendId)");
        before(shrink, "prepared.sendId.equals(sendId)", "ImageReducer.reduce(");
        // The result replaces the original only if no cancel or other file came during the work.
        before(shrink, "if (prepared != in) throw new Refusal(\"unknown_send\");", "keepPrepared(reduced);");
        assertTrue(shrink, shrink.contains("OutOfMemoryError"));
        before(shrink, "finally", "deleteQuietly(reduced.file)");
        String prepare = body(src, "private void prepare(PluginCall call, String text, long threshold, long ticket)");
        assertTrue(prepare, prepare.contains("reducible(f, type.family, threshold, copied.head())"));
        String reducible = body(src, "private static boolean reducible(SendFile f, String family, long threshold");
        before(reducible, "threshold < 0", "ImageReducer.bounds(");
        before(reducible, "ReduceMath.animatedWebp(head)", "ImageReducer.bounds(");
    }

    @Test
    public void shared_event_retained() throws Exception {
        String src = source();
        int plain = 0;
        for (int at = src.indexOf("notifyListeners("); at >= 0; at = src.indexOf("notifyListeners(", at + 1)) {
            String args = call(src, at + "notifyListeners".length());
            assertTrue(args, args.startsWith("(\"transfer\", "));
            if (args.endsWith(", true)")) {
                assertTrue("a retained event outside the shared path: " + args, insideMethod(src, at, "emitShared("));
            } else {
                plain++;
            }
        }
        assertTrue("the transfer events are sent", plain >= 1);
    }

    @Test
    public void sweep_at_load() throws Exception {
        String load = body(source(), "public void load()");
        assertTrue(load, load.contains("TransferCache.sweep("));
        assertTrue(load, load.contains("prep.execute("));
    }

    @Test
    public void cancel_send_keeps_the_sender() throws Exception {
        String src = source();
        String cancel = body(src, "public void cancelSend(PluginCall call)");
        assertTrue(cancel, cancel.contains(".cancel()"));
        assertFalse(cancel, cancel.contains("OutgoingSlot.clear()"));
        before(cancel, ".cancel()", "releaseSendIfOver(");
        String release = body(src, "private void releaseSendIfOver(");
        before(release, "cancelAcknowledged()", "OutgoingSlot.clear()");
        assertTrue(release, release.contains("hasLiveSession()"));
        // A sender stopped by a pause waits for the resume in its slot.
        assertTrue(release, release.contains("!s.waitsForResume()"));
        // Only cancelSend deletes the copy at the release.
        before(release, "if (deleteOnRelease)", "deleteQuietly(f.file)");
    }

    @Test
    public void cancel_send_deletes_the_copies_no_sender_holds() throws Exception {
        String src = source();
        String cancel = body(src, "public void cancelSend(PluginCall call)");
        before(cancel, "synchronized (FILES)", "s = OutgoingSlot.get()");
        before(cancel, "sendCancelled = true", "deleteOnRelease = true");
        assertTrue(cancel, cancel.contains("dropUnheldCopies(s == null ? null : armedFile)"));
        before(cancel, "dropUnheldCopies(", "s.cancel()");
        String drop = body(src, "private static void dropUnheldCopies(SendFile held)");
        before(drop, "prepared != held", "deleteQuietly(prepared.file)");
        before(drop, "armedFile != held", "deleteQuietly(armedFile.file)");
    }

    @Test
    public void different_code_keeps_the_sender_until_told_and_keeps_the_copy() throws Exception {
        String confirm = body(source(), "public void confirmCode(PluginCall call)");
        before(confirm, "synchronized (FILES)", "s.confirmCode(sessionId, same)");
        before(confirm, "s.confirmCode(sessionId, same) && !same", "sendCancelled = true");
        assertFalse(confirm, confirm.contains("deleteOnRelease"));
    }

    @Test
    public void storage_asked_before_contact() throws Exception {
        String src = source();
        String start = body(src, "public void startReceive(PluginCall call)");
        before(start, "requestPermissionForAlias(STORAGE", "beginReceive(");
        assertFalse(start, start.contains("enableReader"));
        String answered = body(src, "private void storageAnswered(PluginCall call)");
        before(answered, "getPermissionState(STORAGE)", "beginReceive(");
        assertTrue(answered, answered.contains("\"storage_denied\""));
        assertTrue(body(src, "private void beginReceive(PluginCall call)").contains("enableReader()"));
        int at = src.indexOf("new MediaStoreSaver(");
        assertTrue(at >= 0);
        String args = call(src, at + "new MediaStoreSaver".length());
        assertTrue(args, args.contains("() -> storageGranted("));
        String granted = body(src, "private static boolean storageGranted(");
        assertTrue(granted, granted.contains("checkSelfPermission("));
        assertFalse(granted, granted.contains("request"));
    }

    @Test
    public void pause_stops_new_sessions() throws Exception {
        String src = source();
        String pause = body(src, "protected void handleOnPause()");
        assertTrue(pause, pause.contains("stopAcceptingNew()"));
        assertTrue(pause, pause.contains("TransferRadio.unpreferHce("));
        // The sender stays for resumeAfterPause: a slot emptied here would need a new arming.
        assertFalse(pause, pause.contains("OutgoingSlot.clear()"));
        String resume = body(src, "protected void handleOnResume()");
        assertTrue(resume, resume.contains(".resumeAfterPause()"));
        assertTrue(resume, resume.contains("TransferRadio.preferHce("));
    }

    @Test
    public void sender_polls_nothing_from_android_15() throws Exception {
        String src = source();
        assertTrue(src.contains("private static final int POLL_OFF_SDK = 35;"));
        String api = body(src, "private static final class Api35");
        assertTrue(src.contains("@RequiresApi(POLL_OFF_SDK)\n    private static final class Api35"));
        // Polling off, card emulation as Android sets it: the receiver still reads this phone.
        assertTrue(api, api.contains(
            "adapter.setDiscoveryTechnology(activity, NfcAdapter.FLAG_READER_DISABLE, NfcAdapter.FLAG_LISTEN_KEEP);"));
        assertTrue(api, api.contains("adapter.resetDiscoveryTechnology(activity);"));
        assertEquals("one place calls the API 35 methods", 1, count(src, ".setDiscoveryTechnology("));
        assertEquals(1, count(src, ".resetDiscoveryTechnology("));
        String sync = body(src, "private void syncPolling()");
        before(sync, "if (Build.VERSION.SDK_INT < POLL_OFF_SDK) return;", "activity.runOnUiThread(");
        // Read on the UI thread, in the order of the reader-mode calls posted there.
        String ui = sync.substring(sync.indexOf("activity.runOnUiThread("));
        assertTrue(ui, ui.contains("resumed && !receiving && senderOffering()"));
        // Only a sender that can still give its file keeps polling off, read under FILES.
        String offering = body(src, "private static boolean senderOffering()");
        before(offering, "synchronized (FILES)", "OutgoingSlot.get()");
        assertTrue(offering, offering.contains(
            "s != null && !sendCancelled && (s.acceptsNew() || s.hasLiveSession())"));
        // A cancel brings polling back at once, before the slot waits for its receiver to be told.
        String cancel = body(src, "public void cancelSend(PluginCall call)");
        before(cancel, "sendCancelled = true;", "syncPolling();");
        before(cancel, "s.cancel();", "syncPolling();");
        before(cancel, "syncPolling();", "releaseSendIfOver(s);");
        String confirm = body(src, "public void confirmCode(PluginCall call)");
        before(confirm, "sendCancelled = true;", "if (!same) syncPolling();");
        assertTrue(ui, ui.contains("if (off == pollingOff) return;"));
        assertTrue(ui, ui.contains("IllegalStateException"));
        // Reader mode and polling off exclude each other: the reset runs first, the polling off after.
        before(body(src, "private void beginReceive(PluginCall call)"), "syncPolling();", "enableReader();");
        before(body(src, "public void stopReceive(PluginCall call)"), "disableReader();", "syncPolling();");
        String pause = body(src, "protected void handleOnPause()");
        before(pause, "resumed = false;", "syncPolling();");
        String resume = body(src, "protected void handleOnResume()");
        before(resume, "resumed = true;", "syncPolling();");
        before(resume, "if (receiving) enableReader();", "syncPolling();");
        before(body(src, "public void armSend(PluginCall call)"), "OutgoingSlot.set(", "syncPolling();");
        String release = body(src, "private void releaseSendIfOver(TransferSender s)");
        // Only a slot just cleared changes the polling: the sweep posts nothing otherwise.
        before(release, "boolean cleared = false;", "if (cleared) syncPolling();");
    }

    @Test
    public void resume_does_not_rearm_an_expired_sender() throws Exception {
        String src = source();
        String resume = body(src, "protected void handleOnResume()");
        assertFalse(resume, resume.contains("resumeAccepting("));
        assertFalse(resume, resume.contains("abandonLive("));
        // The full re-arm (new deadline, fresh attempt count) comes from the user's taps only.
        assertEquals(1, count(src, ".resumeAccepting()"));
        assertTrue(body(src, "public void armSend(PluginCall call)").contains(".resumeAccepting()"));
        assertEquals(1, count(src, ".abandonLive()"));
        assertTrue(body(src, "public void restartSend(PluginCall call)").contains(".abandonLive()"));
    }

    @Test
    public void replaced_sender_reports_nothing() throws Exception {
        String src = source();
        String arm = body(src, "public void armSend(PluginCall call)");
        before(arm, "armedEvents.mute()", "cur.cancel()");
        before(arm, "cur.cancel()", "armedEvents = new SendEvents(");
        String send = body(src, "private boolean send(String type, JSObject ev)");
        before(send, "if (muted) return false;", "emit(SEND, ");
        String events = body(src, "private static final class SendEvents");
        assertEquals("every sender event goes through send", 1, count(events, "emit("));
    }

    /** A takeover is a cancelled event the history tells apart from a user's cancel. */
    @Test
    public void takeover_is_its_own_cancelled_event() throws Exception {
        String events = body(source(), "private static final class SendEvents");
        String takenOver = body(events, "public void takenOver()");
        assertTrue(takenOver, takenOver.contains("event(\"cancelled\", \"send\")"));
        assertTrue(takenOver, takenOver.contains("ev.put(\"takeover\", true);"));
        assertTrue(takenOver, takenOver.contains("ev.put(\"byPeer\", false);"));
        assertTrue(body(events, "public void cancelled(boolean byPeer)").contains("ev.put(\"takeover\", false);"));
    }

    @Test
    public void prepare_answers_every_fault() throws Exception {
        String prepare = body(source(), "private void prepare(PluginCall call, String text, long threshold, long ticket)");
        assertTrue(prepare, prepare.contains("catch (IOException | RuntimeException e)"));
        String fault = prepare.substring(prepare.indexOf("catch (IOException | RuntimeException e)"));
        assertTrue(fault, fault.contains("call.reject(\"read_failed\", \"read_failed\");"));
        assertTrue(prepare, prepare.contains("finally"));
    }

    @Test
    public void probe_lost_keeps_the_session_short() throws Exception {
        String onTag = body(source(), "private void onTag(Tag tag)");
        assertTrue(onTag, onTag.contains("IsoDepLink.open(tag, shortFrameFor == r)"));
        before(onTag, "r.runOn(link)", "if (link.probeLost()) shortFrameFor = r;");
        String link = read(LINK);
        String select = body(link, "public SelectInfo select()");
        before(select, "shortOnly ||", "probeLarge()");
        String probe = body(link, "private boolean probeLarge()");
        before(probe, "catch (TagLostException e)", "probeLost = true;");
        before(probe, "probeLost = true;", "throw e;");
    }

    @Test
    public void expiry_scheduler() throws Exception {
        String src = source();
        int at = src.indexOf("scheduleAtFixedRate(");
        assertTrue(at >= 0);
        String args = call(src, at + "scheduleAtFixedRate".length());
        assertTrue(args, args.contains("TransferProtocol.EXPIRY_SWEEP_MS"));
        assertTrue(args, args.contains("this::sweepIdle"));
        String sweep = body(src, "private void sweepIdle()");
        assertTrue(sweep, sweep.contains(".checkIdle()"));
        assertTrue(sweep, sweep.contains(".expired()"));
        assertTrue(sweep, sweep.contains("releaseSendIfOver("));
    }

    @Test
    public void start_receive_reuses_live_session() throws Exception {
        String begin = body(source(), "private void beginReceive(PluginCall call)");
        before(begin, "ReceiveSlot.get()", "new ReceiveSession(");
        before(begin, ".live()", "new ReceiveSession(");
        assertTrue(begin, begin.contains("ReceiveSlot.set("));
    }

    @Test
    public void tags_run_one_contact_at_a_time() throws Exception {
        String src = source();
        String onTag = body(src, "private void onTag(Tag tag)");
        before(onTag, "contactRunning.compareAndSet(false, true)", "receive.execute(");
        assertTrue(onTag, onTag.contains("IsoDepLink.open(tag, "));
        assertTrue(onTag, onTag.contains(".runOn("));
        assertTrue(onTag, onTag.contains("contactRunning.set(false)"));
    }

    @Test
    public void decisions_bound_to_the_session_shown() throws Exception {
        String src = source();
        String[][] calls = {{"decide", "r.decide("}, {"cancelReceive", "r.cancel()"}, {"replaceReceive", "r.replace()"}};
        for (String[] c : calls) {
            String b = body(src, "public void " + c[0] + "(PluginCall call)");
            before(b, "synchronized (r)", "sessionId.equals(r.sessionIdHex())");
            before(b, "sessionId.equals(r.sessionIdHex())", c[1]);
        }
        assertTrue(body(src, "public void confirmCode(PluginCall call)").contains(".confirmCode(sessionId, "));
    }

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    /** True when position at lies inside the body of a method whose header contains header. */
    private static boolean insideMethod(String src, int at, String header) {
        for (int h = src.indexOf(header); h >= 0; h = src.indexOf(header, h + 1)) {
            int open = src.indexOf('{', h);
            String b = block(src, open);
            if (at > open && at < open + b.length()) return true;
        }
        return false;
    }

    @Test
    public void receive_state_only_while_live() throws Exception {
        String get = body(source(), "public void getState(PluginCall call)");
        before(get, "synchronized (r)", "r.live()");
        before(get, "r.live()", "RECEIVE.snapshotOf(r.sessionIdHex(), r.accepted())");
        assertFalse(get, get.contains("RECEIVE.snapshot(r.sessionIdHex())"));
    }

    @Test
    public void start_receive_passes_the_device_check() throws Exception {
        String begin = body(source(), "private void beginReceive(PluginCall call)");
        assertTrue(begin, begin.contains("call.getBoolean(\"verifyDevice\", false)"));
        assertTrue(begin, begin.contains("\"|\" + verify"));
        assertTrue(begin, begin.contains("new ReceiveSession(max, threshold, name, wifiBlock, verify, "));
        assertTrue(begin, begin.contains("cur.setVerifyDevice(verify)"));
    }

    @Test
    public void wifi_readiness_never_replaces_a_kept_receiver() throws Exception {
        String begin = body(source(), "private void beginReceive(PluginCall call)");
        assertTrue(begin, begin.contains("String params = max + \"|\" + threshold + \"|\" + name + \"|\" + verify;"));
        assertFalse(begin, begin.contains("+ wifiBlock"));
        before(begin, "cur.setVerifyDevice(verify)", "cur.setWifiBlock(wifiBlock)");
        assertTrue(begin, begin.contains("int wifiBlock = TransferRadio.wifiBlock(app);"));
        assertFalse(begin, begin.contains("if (wifiBlock"));
    }

    @Test
    public void decide_confirms_the_code_of_the_same_session() throws Exception {
        String b = body(source(), "public void decide(PluginCall call)");
        before(b, "sessionId.equals(r.sessionIdHex())", "r.confirmCode(sessionId, true)");
        before(b, "r.confirmCode(sessionId, true)", "r.decide(sessionId, accept, link)");
    }

    @Test
    public void wifi_location_alias_has_fine_and_coarse() throws Exception {
        String src = source();
        Matcher m = Pattern.compile("@Permission\\(alias = WifiAccess\\.LOCATION, strings = \\{([^}]*)\\}").matcher(src);
        assertTrue("wifiLocation alias declared", m.find());
        assertTrue(m.group(1), m.group(1).contains("Manifest.permission.ACCESS_FINE_LOCATION"));
        assertTrue(m.group(1), m.group(1).contains("Manifest.permission.ACCESS_COARSE_LOCATION"));
        Matcher n = Pattern.compile("@Permission\\(alias = WifiAccess\\.NEARBY, strings = \\{([^}]*)\\}").matcher(src);
        assertTrue("wifiNearby alias declared", n.find());
        assertTrue(n.group(1), n.group(1).contains("Manifest.permission.NEARBY_WIFI_DEVICES"));
    }

    @Test
    public void wifi_state_reads_each_permission_string() throws Exception {
        String state = body(source(), "private String wifiState()");
        assertTrue(state, state.contains("checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)"));
        assertTrue(state, state.contains("checkSelfPermission(ctx, Manifest.permission.NEARBY_WIFI_DEVICES)"));
        assertTrue(state, state.contains("WifiAccess.state("));
        assertFalse(state, state.contains("getPermissionState("));
        assertTrue(body(source(), "private void wifiAnswered(PluginCall call)").contains("resolveWifi(call)"));
    }

    @Test
    public void wifi_offered_only_when_ready_and_granted() throws Exception {
        String arm = body(source(), "public void armSend(PluginCall call)");
        before(arm, "TransferRadio.wifiReady(getContext())", "new TransferSender(f, verify, name, wifiDirect, ");
        before(arm, "WifiAccess.GRANTED.equals(wifiState())", "new TransferSender(f, verify, name, wifiDirect, ");
        before(arm, "armedWifi == wifiDirect", "cur.resumeAccepting()");
        assertTrue(arm, arm.contains("if (wifiDirect) sender.wifi = new WifiHost("));
        String begin = body(source(), "private void beginReceive(PluginCall call)");
        assertTrue(begin, begin.contains("TransferRadio.wifiBlock(app)"));
        assertTrue(begin, begin.contains("r.wifi = new WifiClient("));
        String decide = body(source(), "public void decide(PluginCall call)");
        assertTrue(decide, decide.contains("LinkChoice.WIFI.equals(link) && !WifiAccess.GRANTED.equals(wifiState())"));
    }

    @Test
    public void rearm_keeps_the_device_check_and_name() throws Exception {
        String arm = body(source(), "public void armSend(PluginCall call)");
        before(arm, "armedVerify == verify", "cur.resumeAccepting()");
        before(arm, "name.equals(armedName)", "cur.resumeAccepting()");
        before(arm, "armedVerify = verify", "new TransferSender(f, verify, name, ");
        before(arm, "armedName = name", "new TransferSender(f, verify, name, ");
    }

    @Test
    public void shared_uri_checked() throws Exception {
        String src = source();
        String take = body(src, "private void takeShare(Intent intent)");
        before(take, "!BuildConfig.NFC_TRANSFER", "ShareForward.ACTION.equals(intent.getAction())");
        before(take, "ShareForward.ACTION.equals(intent.getAction())", "NfcLaunchGuard.isFresh(");
        before(take, "NfcLaunchGuard.isFresh(", "intent.putExtra(NfcLaunchGuard.EXTRA_HANDLED, true)");
        before(take, "ShareForward.readable(", "pendingShare = ");
        // The checks and the stored string use the URI parsed again from its string form.
        before(take, "Uri data = Uri.parse(received.toString());", "ShareForward.covered(");
        before(take, "Uri data = Uri.parse(received.toString());", "ShareForward.readable(data.getScheme(), data.getAuthority()");
        before(take, "ShareForward.readable(", "uri = data.toString();");
        String prepareSend = body(src, "public void prepareSend(PluginCall call)");
        before(prepareSend, "SHARE_ORIGIN.equals(call.getString(\"origin\"))", "copies.execute(");
        assertTrue(prepareSend, prepareSend.contains("ShareForward.foreign(parsed.getScheme(), parsed.getAuthority(), "
            + "getContext().getPackageName())"));
        assertTrue(src.contains("private static final String SHARE_ORIGIN = \"share\";"));
        assertTrue(take, take.contains("ShareForward.covered("));
        assertTrue(take, take.contains("getContext().getPackageName()"));
        assertTrue(take, take.contains("catch (RuntimeException e)"));
        before(take, "pendingShare = ", "emitShared(");
        assertTrue(body(src, "public void load()").contains("takeShare(activity.getIntent())"));
        String onNew = body(src, "protected void handleOnNewIntent(Intent intent)");
        before(onNew, "super.handleOnNewIntent(intent)", "takeShare(intent)");
        String emit = body(src, "private void emitShared(String uri)");
        assertTrue(emit, emit.contains("\"shared\""));
        assertTrue(emit, emit.contains("notifyListeners(\"transfer\", ev, true)"));
    }

    @Test
    public void pending_share_taken_once() throws Exception {
        String take = body(source(), "public void takePendingShare(PluginCall call)");
        before(take, "synchronized (FILES)", "uri = pendingShare");
        before(take, "uri = pendingShare", "pendingShare = null");
        assertTrue(take, take.contains("ret.put(\"uri\", uri == null ? JSONObject.NULL : uri)"));
    }
}
