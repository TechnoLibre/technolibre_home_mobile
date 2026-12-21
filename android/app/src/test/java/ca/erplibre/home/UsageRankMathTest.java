package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

/**
 * UsageRankMath turns usage events into foreground time clipped to a
 * window, sums network bytes per UID and ranks both, names UID kinds,
 * picks the mobile query mode, and parses /proc for the app's own process.
 */
public class UsageRankMathTest {

    private static final double EPS = 1e-9;
    private static final long S = 1_000_000L;
    private static final long M = 60_000L;
    private static final long E = S + UsageRankMath.HOUR_MS;

    private static UsageRankMath.UsageEventRow row(String pkg, String cls, long t, int type) {
        return new UsageRankMath.UsageEventRow(pkg, cls, t, type);
    }

    private static Map<String, Long> fg(UsageRankMath.UsageEventRow... rows) {
        return UsageRankMath.foregroundMs(Arrays.asList(rows), S, E);
    }

    @Test
    public void period_ms_maps_the_three_periods_and_refuses_others() {
        assertEquals(3_600_000L, UsageRankMath.periodMs("1h"));
        assertEquals(86_400_000L, UsageRankMath.periodMs("24h"));
        assertEquals(604_800_000L, UsageRankMath.periodMs("7d"));
        assertEquals(-1L, UsageRankMath.periodMs("2h"));
        assertEquals(-1L, UsageRankMath.periodMs(null));
    }

    @Test
    public void clamp_limit_defaults_and_bounds() {
        assertEquals(20, UsageRankMath.clampLimit(null));
        assertEquals(20, UsageRankMath.clampLimit("x"));
        assertEquals(5, UsageRankMath.clampLimit(5));
        assertEquals(7, UsageRankMath.clampLimit(7.9));
        assertEquals(1, UsageRankMath.clampLimit(0));
        assertEquals(50, UsageRankMath.clampLimit(500));
    }

    @Test
    public void usage_event_accepts_the_five_read_types_only() {
        assertTrue(UsageRankMath.isUsageEvent(1));
        assertTrue(UsageRankMath.isUsageEvent(2));
        assertTrue(UsageRankMath.isUsageEvent(16));
        assertTrue(UsageRankMath.isUsageEvent(23));
        assertTrue(UsageRankMath.isUsageEvent(26));
        assertFalse(UsageRankMath.isUsageEvent(0));
        assertFalse(UsageRankMath.isUsageEvent(15));
    }

    @Test
    public void foreground_counts_a_session_inside_the_window() {
        assertEquals(Collections.singletonMap("a", 20 * M),
                fg(row("a", "A", S + 10 * M, 1), row("a", "A", S + 30 * M, 2)));
    }

    @Test
    public void foreground_counts_a_session_begun_before_the_window_from_its_start() {
        assertEquals(Collections.singletonMap("a", 5 * M), fg(row("a", "A", S + 5 * M, 2)));
        assertEquals(Collections.singletonMap("a", 10 * M),
                fg(row("a", "A", S - 10 * M, 1), row("a", "A", S + 10 * M, 2)));
    }

    @Test
    public void foreground_counts_an_open_session_to_the_end() {
        assertEquals(Collections.singletonMap("a", 10 * M), fg(row("a", "A", S + 50 * M, 1)));
    }

    @Test
    public void foreground_counts_a_session_open_across_the_whole_window() {
        assertEquals(Collections.singletonMap("a", 60 * M), fg(row("a", "A", S - 30 * M, 1)));
    }

    @Test
    public void foreground_ignores_intervals_ended_before_the_window() {
        assertTrue(fg(
                row("a", "A", S - 30 * M, 1),
                row("a", "A", S - 20 * M, 2),
                row("android", null, S - 10 * M, 16)).isEmpty());
        Map<String, Long> out = fg(
                row("a", "A", S - 30 * M, 1),
                row("a", "A", S - 20 * M, 2),
                row("android", null, S - 10 * M, 16),
                row("b", "B", S + 5 * M, 2));
        assertFalse(out.containsKey("b"));
    }

    @Test
    public void foreground_counts_overlapping_activities_of_one_app_once() {
        assertEquals(Collections.singletonMap("p", 15 * M), fg(
                row("p", "A", S, 1),
                row("p", "B", S + 5 * M, 1),
                row("p", "A", S + 10 * M, 2),
                row("p", "B", S + 15 * M, 2)));
    }

    @Test
    public void foreground_screen_off_closes_open_sessions() {
        assertEquals(Collections.singletonMap("a", 15 * M), fg(
                row("a", "A", S + 10 * M, 1),
                row("android", null, S + 20 * M, 16),
                row("a", "A", S + 40 * M, 1),
                row("a", "A", S + 45 * M, 2)));
    }

    @Test
    public void foreground_unseen_close_after_screen_off_stops_at_the_screen_off() {
        assertEquals(Collections.singletonMap("a", 20 * M), fg(
                row("android", null, S + 20 * M, 16),
                row("a", "A", S + 30 * M, 2)));
    }

    @Test
    public void foreground_stop_after_pause_adds_nothing() {
        assertEquals(Collections.singletonMap("a", 10 * M), fg(
                row("a", "A", S + 10 * M, 1),
                row("a", "A", S + 20 * M, 2),
                row("a", "A", S + 25 * M, 23)));
    }

    @Test
    public void foreground_leaves_out_zero_and_empty() {
        assertTrue(UsageRankMath.foregroundMs(
                Collections.<UsageRankMath.UsageEventRow>emptyList(), S, E).isEmpty());
        assertFalse(fg(row("a", "A", S + 10 * M, 1), row("a", "A", S + 10 * M, 2))
                .containsKey("a"));
    }

    @Test
    public void rank_by_value_sorts_desc_ties_by_key_and_limits() {
        Map<String, Long> values = new HashMap<>();
        values.put("b", 5L);
        values.put("a", 5L);
        values.put("c", 9L);
        values.put("z", 0L);
        List<String> keys = new ArrayList<>();
        for (Map.Entry<String, Long> e : UsageRankMath.rankByValue(values, 2)) keys.add(e.getKey());
        assertEquals(Arrays.asList("c", "a"), keys);
    }

    @Test
    public void add_bytes_sums_every_bucket_of_a_uid() {
        Map<Integer, Long> m = new HashMap<>();
        UsageRankMath.addBytes(m, 10001, 100, 20);
        UsageRankMath.addBytes(m, 10001, 100, 20);
        assertEquals(Long.valueOf(240L), m.get(10001));
        UsageRankMath.addBytes(m, 10001, -1, 5);
        assertEquals(Long.valueOf(245L), m.get(10001));
    }

    @Test
    public void rank_network_joins_wifi_and_mobile_and_drops_zero() {
        Map<Integer, Long> wifi = new HashMap<>();
        wifi.put(10001, 500L);
        wifi.put(10002, 100L);
        wifi.put(-4, 50L);
        Map<Integer, Long> mobile = new HashMap<>();
        mobile.put(10002, 900L);
        mobile.put(10003, 0L);

        List<UsageRankMath.NetRow> rows = UsageRankMath.rankNetwork(wifi, mobile, 10);
        List<Integer> uids = new ArrayList<>();
        for (UsageRankMath.NetRow r : rows) uids.add(r.uid);
        assertEquals(Arrays.asList(10002, 10001, -4), uids);
        assertEquals(100L, rows.get(0).wifiBytes);
        assertEquals(900L, rows.get(0).mobileBytes);
        assertEquals(1000L, rows.get(0).total());
        assertFalse(uids.contains(10003));

        uids.clear();
        for (UsageRankMath.NetRow r : UsageRankMath.rankNetwork(wifi, mobile, 2)) uids.add(r.uid);
        assertEquals(Arrays.asList(10002, 10001), uids);
    }

    @Test
    public void uid_kind_names_special_and_system_uids() {
        assertEquals("removed", UsageRankMath.uidKind(-4));
        assertEquals("tethering", UsageRankMath.uidKind(-5));
        assertEquals("system", UsageRankMath.uidKind(-1));
        assertEquals("system", UsageRankMath.uidKind(0));
        assertEquals("system", UsageRankMath.uidKind(1000));
        assertEquals("system", UsageRankMath.uidKind(1001000));
        assertEquals("app", UsageRankMath.uidKind(10123));
        assertEquals("app", UsageRankMath.uidKind(1010123));
    }

    @Test
    public void mobile_query_by_api_level_and_permission() {
        assertEquals("all", UsageRankMath.mobileQuery(29, false));
        assertEquals("all", UsageRankMath.mobileQuery(34, true));
        assertEquals("subscriber", UsageRankMath.mobileQuery(28, true));
        assertEquals("needs_permission", UsageRankMath.mobileQuery(24, false));
    }

    @Test
    public void parse_proc_stat_reads_after_the_last_parenthesis() {
        UsageRankMath.ProcStat a = UsageRankMath.parseProcStat(
                "1234 (ca.example:a b) S 1 2 3 4 5 6 7 8 9 10 300 200 0 0 20 0 42 0 5000 99");
        assertEquals(500L, a.cpuTicks);
        assertEquals(42, a.threads);
        assertEquals(5000L, a.startTicks);

        UsageRankMath.ProcStat b = UsageRankMath.parseProcStat(
                "77 (a) b) R 1 2 3 4 5 6 7 8 9 10 1 1 0 0 20 0 3 0 10");
        assertEquals(2L, b.cpuTicks);
        assertEquals(3, b.threads);
        assertEquals(10L, b.startTicks);

        assertNull(UsageRankMath.parseProcStat(null));
        assertNull(UsageRankMath.parseProcStat("12 noparen S 1"));
        assertNull(UsageRankMath.parseProcStat("12 (x) S 1 2"));
        assertNull(UsageRankMath.parseProcStat(
                "12 (x) S 1 2 3 4 5 6 7 8 9 10 abc 200 0 0 20 0 42 0 5000"));
    }

    @Test
    public void parse_uptime() {
        assertEquals(354.25, UsageRankMath.parseUptimeSec("354.25 1200.50"), EPS);
        assertNull(UsageRankMath.parseUptimeSec(null));
        assertNull(UsageRankMath.parseUptimeSec(""));
        assertNull(UsageRankMath.parseUptimeSec("abc"));
    }

    @Test
    public void cpu_pct_since_start_over_all_cores() {
        assertEquals(1.25, UsageRankMath.cpuPctSinceStart(500, 1000, 110.0, 100, 4), EPS);
        assertNull(UsageRankMath.cpuPctSinceStart(5, 20000, 100.0, 100, 4));
        assertNull(UsageRankMath.cpuPctSinceStart(500, 1000, 110.0, 0, 4));
        assertNull(UsageRankMath.cpuPctSinceStart(500, 1000, 110.0, 100, 0));
        assertEquals(100.0, UsageRankMath.cpuPctSinceStart(100000, 0, 10.0, 100, 1), EPS);
        assertEquals(2500L, UsageRankMath.ticksToMs(250, 100));
        assertEquals(0L, UsageRankMath.ticksToMs(250, 0));
    }
}
