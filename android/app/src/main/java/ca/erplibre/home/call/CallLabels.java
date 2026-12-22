package ca.erplibre.home.call;

import org.json.JSONObject;

/**
 * The texts of the call notifications and their actions, in the app's
 * language, as the page sends them with each call (CallLabels of
 * callPlugin.ts). A missing text is "".
 */
public final class CallLabels {

    public final String incoming;
    public final String ongoing;
    public final String answer;
    public final String decline;
    public final String hangup;
    public final String mute;
    public final String unmute;
    public final String missed;

    private CallLabels(JSONObject o) {
        incoming = text(o, "incoming");
        ongoing = text(o, "ongoing");
        answer = text(o, "answer");
        decline = text(o, "decline");
        hangup = text(o, "hangup");
        mute = text(o, "mute");
        unmute = text(o, "unmute");
        missed = text(o, "missed");
    }

    /** The labels of o; null gives every text "". */
    public static CallLabels from(JSONObject o) {
        return new CallLabels(o);
    }

    private static String text(JSONObject o, String key) {
        if (o == null) return "";
        Object v = o.opt(key);
        return v instanceof String ? (String) v : "";
    }
}
