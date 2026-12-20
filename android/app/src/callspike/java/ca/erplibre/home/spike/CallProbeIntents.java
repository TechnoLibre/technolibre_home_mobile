package ca.erplibre.home.spike;

/**
 * What CallProbe does with a launch intent's spike_join extra. The
 * activity is exported, so any app can send that extra; the probe keeps
 * it for the page (which then joins the call with the microphone, on the
 * bench account only) when the build is debuggable AND the probe's switch
 * is on. A release build of the probe, or the switch off, drops it.
 *
 * Plain Java without R or BuildConfig: the JVM tests run it with or
 * without -PcallSpike, the caller passing BuildConfig.DEBUG and the
 * switch.
 */
final class CallProbeIntents {

    /** The reason logged when the build is not debuggable. */
    static final String NOT_DEBUGGABLE = "not_debuggable";

    /** The reason logged when the probe's switch is off. */
    static final String PROBE_OFF = "probe_off";

    private CallProbeIntents() {
    }

    /**
     * Why a spike_join extra is dropped: NOT_DEBUGGABLE first, then
     * PROBE_OFF; null when the build is debuggable and the switch is on.
     */
    static String ignoreReason(boolean debuggable, boolean on) {
        if (!debuggable) return NOT_DEBUGGABLE;
        if (!on) return PROBE_OFF;
        return null;
    }

    /** The spike_join value to keep for the page, or null when it is absent or dropped. */
    static String joinToKeep(boolean debuggable, boolean on, String join) {
        if (join == null) return null;
        return ignoreReason(debuggable, on) == null ? join : null;
    }
}
