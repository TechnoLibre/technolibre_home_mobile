package ca.erplibre.home;

import java.util.AbstractMap;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Pure conversions behind the app rankings and the own-process detail of
 * DeviceStatsPlugin: foreground time per package from usage events clipped
 * to a window, network bytes summed per UID and ranked, UID kinds, the
 * mobile query mode per API level, and the /proc fields of the app's own
 * process.
 *
 * No android.* class is touched: the Android constants these methods
 * decode are written as their numeric values, which the platform never
 * changes once published, so plain JUnit runs them.
 */
final class UsageRankMath {

    static final long HOUR_MS = 3_600_000L;
    static final int DEFAULT_LIMIT = 20;
    static final int MAX_LIMIT = 50;

    /**
     * How far before the window the usage events are read: a session opened
     * before the window and still open has no event inside it, and is seen
     * only through its earlier RESUMED.
     */
    static final long USAGE_LOOKBACK_MS = 86_400_000L;

    /** UsageEvents.Event types; 1 and 2 are also MOVE_TO_FOREGROUND / MOVE_TO_BACKGROUND. */
    static final int EVENT_RESUMED = 1;
    static final int EVENT_PAUSED = 2;
    static final int EVENT_SCREEN_NON_INTERACTIVE = 16;
    static final int EVENT_STOPPED = 23;
    static final int EVENT_DEVICE_SHUTDOWN = 26;

    /** NetworkStats.Bucket.UID_REMOVED / UID_TETHERING, Process.FIRST_APPLICATION_UID, UserHandle.PER_USER_RANGE. */
    static final int UID_REMOVED = -4;
    static final int UID_TETHERING = -5;
    static final int FIRST_APPLICATION_UID = 10_000;
    static final int PER_USER_RANGE = 100_000;

    private UsageRankMath() {}

    // ── Requests ─────────────────────────────────────────────────────────────

    /** Window length of {@code "1h"}, {@code "24h"} or {@code "7d"}; -1 for anything else. */
    static long periodMs(String period) {
        if ("1h".equals(period)) return HOUR_MS;
        if ("24h".equals(period)) return 24 * HOUR_MS;
        if ("7d".equals(period)) return 7 * 24 * HOUR_MS;
        return -1;
    }

    /** A Number truncated to int and clamped to 1..MAX_LIMIT; anything else DEFAULT_LIMIT. */
    static int clampLimit(Object raw) {
        if (!(raw instanceof Number)) return DEFAULT_LIMIT;
        long v = (long) ((Number) raw).doubleValue();
        return (int) Math.max(1, Math.min(MAX_LIMIT, v));
    }

    // ── Foreground time ──────────────────────────────────────────────────────

    /** True for the five event types foregroundMs reads. */
    static boolean isUsageEvent(int type) {
        return type == EVENT_RESUMED || type == EVENT_PAUSED
                || type == EVENT_SCREEN_NON_INTERACTIVE || type == EVENT_STOPPED
                || type == EVENT_DEVICE_SHUTDOWN;
    }

    /** One usage event: package, activity class (null for device-wide events), time, type. */
    static final class UsageEventRow {
        final String pkg;
        final String cls;
        final long timeMs;
        final int type;

        UsageEventRow(String pkg, String cls, long timeMs, int type) {
            this.pkg = pkg;
            this.cls = cls;
            this.timeMs = timeMs;
            this.type = type;
        }
    }

    /**
     * Foreground milliseconds per package inside {@code [start, end]}.
     *
     * <p>{@code events} are in time order and may begin before {@code start}.
     * Each (package, class) pair is a session: RESUMED opens it at
     * {@code max(ts, start)} unless already open; PAUSED or STOPPED closes an
     * open one at {@code min(ts, end)}. A close whose pair had no earlier
     * event in the list belongs to a session begun before the events read:
     * it counts from {@code start}, cut at the first screen-off or shutdown
     * of the list when one came before it. A screen-off or shutdown closes
     * every open session at its time; sessions still open at the end close
     * at {@code end}. An interval with {@code to <= from} is dropped, so a
     * close before {@code start} adds nothing and never a negative length.
     * The intervals of one package are merged before summing, so two
     * overlapping activities count once; packages with 0 ms are left out.
     */
    static Map<String, Long> foregroundMs(List<UsageEventRow> events, long start, long end) {
        Map<String, List<long[]>> intervals = new HashMap<>();
        Map<String, Long> openFrom = new LinkedHashMap<>();
        Map<String, String> openPkg = new HashMap<>();
        Set<String> seen = new HashSet<>();
        Long firstCloseAll = null;

        for (UsageEventRow e : events) {
            if (e.type == EVENT_SCREEN_NON_INTERACTIVE || e.type == EVENT_DEVICE_SHUTDOWN) {
                if (firstCloseAll == null) firstCloseAll = e.timeMs;
                long to = Math.min(e.timeMs, end);
                for (Map.Entry<String, Long> o : openFrom.entrySet()) {
                    addInterval(intervals, openPkg.get(o.getKey()), o.getValue(), to);
                }
                openFrom.clear();
                continue;
            }
            if (e.pkg == null || !isUsageEvent(e.type)) continue;
            String key = e.pkg + '\u0000' + e.cls;
            boolean wasSeen = !seen.add(key);
            if (e.type == EVENT_RESUMED) {
                if (!openFrom.containsKey(key)) {
                    openFrom.put(key, Math.max(e.timeMs, start));
                    openPkg.put(key, e.pkg);
                }
            } else {
                long to = Math.min(e.timeMs, end);
                Long from = openFrom.remove(key);
                if (from != null) {
                    addInterval(intervals, e.pkg, from, to);
                } else if (!wasSeen) {
                    if (firstCloseAll != null) to = Math.min(to, firstCloseAll);
                    addInterval(intervals, e.pkg, start, to);
                }
            }
        }
        for (Map.Entry<String, Long> o : openFrom.entrySet()) {
            addInterval(intervals, openPkg.get(o.getKey()), o.getValue(), end);
        }

        Map<String, Long> out = new HashMap<>();
        for (Map.Entry<String, List<long[]>> p : intervals.entrySet()) {
            long total = unionLength(p.getValue());
            if (total > 0) out.put(p.getKey(), total);
        }
        return out;
    }

    private static void addInterval(Map<String, List<long[]>> into, String pkg, long from, long to) {
        if (to <= from) return;
        List<long[]> list = into.get(pkg);
        if (list == null) {
            list = new ArrayList<>();
            into.put(pkg, list);
        }
        list.add(new long[] {from, to});
    }

    /** Length of the union of {@code [from, to]} intervals. */
    private static long unionLength(List<long[]> list) {
        Collections.sort(list, new Comparator<long[]>() {
            @Override
            public int compare(long[] a, long[] b) {
                return Long.compare(a[0], b[0]);
            }
        });
        long total = 0;
        long curFrom = 0;
        long curTo = 0;
        boolean has = false;
        for (long[] iv : list) {
            if (has && iv[0] <= curTo) {
                curTo = Math.max(curTo, iv[1]);
            } else {
                if (has) total += curTo - curFrom;
                curFrom = iv[0];
                curTo = iv[1];
                has = true;
            }
        }
        if (has) total += curTo - curFrom;
        return total;
    }

    // ── Rankings ─────────────────────────────────────────────────────────────

    /** Entries with a value > 0, descending, ties by key ascending, at most {@code limit}. */
    static List<Map.Entry<String, Long>> rankByValue(Map<String, Long> values, int limit) {
        List<Map.Entry<String, Long>> rows = new ArrayList<>();
        for (Map.Entry<String, Long> e : values.entrySet()) {
            if (e.getValue() != null && e.getValue() > 0) {
                rows.add(new AbstractMap.SimpleImmutableEntry<>(e.getKey(), e.getValue()));
            }
        }
        Collections.sort(rows, new Comparator<Map.Entry<String, Long>>() {
            @Override
            public int compare(Map.Entry<String, Long> a, Map.Entry<String, Long> b) {
                int c = Long.compare(b.getValue(), a.getValue());
                return c != 0 ? c : a.getKey().compareTo(b.getKey());
            }
        });
        return rows.size() > limit ? new ArrayList<>(rows.subList(0, Math.max(0, limit))) : rows;
    }

    /**
     * Adds one bucket's bytes to the UID's sum; a UID has one bucket per
     * state, tag and roaming value, so buckets add up instead of replacing.
     * A negative count (unknown) counts as 0.
     */
    static void addBytes(Map<Integer, Long> into, int uid, long rx, long tx) {
        long add = Math.max(rx, 0) + Math.max(tx, 0);
        Long cur = into.get(uid);
        into.put(uid, (cur == null ? 0L : cur) + add);
    }

    /** One network ranking row: bytes over Wi-Fi and over mobile data for a UID. */
    static final class NetRow {
        final int uid;
        final long wifiBytes;
        final long mobileBytes;

        NetRow(int uid, long wifiBytes, long mobileBytes) {
            this.uid = uid;
            this.wifiBytes = wifiBytes;
            this.mobileBytes = mobileBytes;
        }

        long total() {
            return wifiBytes + mobileBytes;
        }
    }

    /**
     * Union of the UIDs of both maps, an absent side read as 0; rows with a
     * total > 0, descending total, ties by uid ascending, at most {@code limit}.
     */
    static List<NetRow> rankNetwork(Map<Integer, Long> wifi, Map<Integer, Long> mobile, int limit) {
        Set<Integer> uids = new TreeSet<>(wifi.keySet());
        uids.addAll(mobile.keySet());
        List<NetRow> rows = new ArrayList<>();
        for (Integer uid : uids) {
            NetRow r = new NetRow(uid, orZero(wifi.get(uid)), orZero(mobile.get(uid)));
            if (r.total() > 0) rows.add(r);
        }
        Collections.sort(rows, new Comparator<NetRow>() {
            @Override
            public int compare(NetRow a, NetRow b) {
                int c = Long.compare(b.total(), a.total());
                return c != 0 ? c : Integer.compare(a.uid, b.uid);
            }
        });
        return rows.size() > limit ? new ArrayList<>(rows.subList(0, Math.max(0, limit))) : rows;
    }

    private static long orZero(Long v) {
        return v == null ? 0L : v;
    }

    /**
     * {@code "removed"}, {@code "tethering"}, {@code "system"} (other negative
     * UIDs and UIDs below FIRST_APPLICATION_UID in their user's range) or
     * {@code "app"}.
     */
    static String uidKind(int uid) {
        if (uid == UID_REMOVED) return "removed";
        if (uid == UID_TETHERING) return "tethering";
        if (uid < 0) return "system";
        if (uid % PER_USER_RANGE < FIRST_APPLICATION_UID) return "system";
        return "app";
    }

    /**
     * How mobile bytes are queried: {@code "all"} from Android 10 (API 29),
     * where a null subscriber covers every mobile network; below, a null
     * subscriber matches nothing and would read 0, so the subscriber id is
     * needed: {@code "subscriber"} when READ_PHONE_STATE is granted, else
     * {@code "needs_permission"}.
     */
    static String mobileQuery(int sdkInt, boolean phoneGranted) {
        if (sdkInt >= 29) return "all";
        return phoneGranted ? "subscriber" : "needs_permission";
    }

    // ── Own process (/proc) ──────────────────────────────────────────────────

    /** Fields of /proc/self/stat: utime + stime, thread count, start time, in clock ticks. */
    static final class ProcStat {
        final long cpuTicks;
        final int threads;
        final long startTicks;

        ProcStat(long cpuTicks, int threads, long startTicks) {
            this.cpuTicks = cpuTicks;
            this.threads = threads;
            this.startTicks = startTicks;
        }
    }

    /**
     * Parses a /proc/[pid]/stat line. The command name is in parentheses and
     * may hold spaces and parentheses itself, so the fields are split after
     * the LAST {@code )}: token 0 is the state, 11 utime, 12 stime,
     * 17 num_threads, 19 starttime. Null when the line is null, has no
     * {@code )}, or too few or non-numeric tokens.
     */
    static ProcStat parseProcStat(String line) {
        if (line == null) return null;
        int close = line.lastIndexOf(')');
        if (close < 0) return null;
        String[] t = line.substring(close + 1).trim().split("\\s+");
        if (t.length < 20) return null;
        try {
            long cpu = Long.parseLong(t[11]) + Long.parseLong(t[12]);
            int threads = Integer.parseInt(t[17]);
            long startTicks = Long.parseLong(t[19]);
            return new ProcStat(cpu, threads, startTicks);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** First number of /proc/uptime (seconds since boot); null when unreadable. */
    static Double parseUptimeSec(String line) {
        if (line == null) return null;
        String s = line.trim();
        if (s.isEmpty()) return null;
        try {
            double v = Double.parseDouble(s.split("\\s+")[0]);
            return Double.isNaN(v) || Double.isInfinite(v) ? null : v;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Clock ticks to milliseconds; 0 when {@code clkTck <= 0}. */
    static long ticksToMs(long ticks, long clkTck) {
        if (clkTck <= 0) return 0;
        return ticks * 1000L / clkTck;
    }

    /**
     * Average CPU use since the process started, over all cores, in percent:
     * {@code cpuSec / (wallSec * cores) * 100} with
     * {@code wallSec = uptimeSec - startTicks / clkTck}, clamped to 0..100.
     * Null when {@code clkTck <= 0}, {@code cores <= 0} or {@code wallSec <= 0}.
     */
    static Double cpuPctSinceStart(long cpuTicks, long startTicks, double uptimeSec,
                                   long clkTck, int cores) {
        if (clkTck <= 0 || cores <= 0) return null;
        double wallSec = uptimeSec - (double) startTicks / clkTck;
        if (!(wallSec > 0)) return null;
        double cpuSec = (double) cpuTicks / clkTck;
        double pct = cpuSec / (wallSec * cores) * 100.0;
        return Math.max(0.0, Math.min(100.0, pct));
    }
}
