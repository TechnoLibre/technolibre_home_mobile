package ca.erplibre.home.call;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The Decline, Hang up and Mute buttons of the call notifications. Not
 * exported: only the app's own explicit PendingIntents reach it. Each
 * button becomes a call event for the page (CallPlugin.emit), kept until
 * the page listens. A button for a call that is no longer the app's does
 * nothing, except Decline, which removes the invitation's notification in
 * any case: an invitation left by an earlier process keeps no other way
 * out. While no page listens (the activity is gone), Hang up leaves the
 * call natively, as a swipe from Recents does, and Decline ends the
 * invitation natively as rejected, without leave_call since it was never
 * joined.
 */
public class CallActionReceiver extends BroadcastReceiver {

    static final String ACTION_DECLINE = "ca.erplibre.home.call.DECLINE";
    static final String ACTION_HANGUP = "ca.erplibre.home.call.HANGUP";
    static final String ACTION_MUTE = "ca.erplibre.home.call.MUTE";
    private static final String EXTRA_CALL_ID = "callId";
    private static final String EXTRA_MUTED = "muted";

    /** The broadcast of one button; muted is the state Mute asks for, ignored by the others. */
    static PendingIntent intent(Context c, String action, String callId, boolean muted) {
        Intent i = new Intent(c, CallActionReceiver.class)
            .setAction(action)
            .putExtra(EXTRA_CALL_ID, callId)
            .putExtra(EXTRA_MUTED, muted);
        return PendingIntent.getBroadcast(c, action.hashCode(), i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        String callId = intent.getStringExtra(EXTRA_CALL_ID);
        if (ACTION_DECLINE.equals(action)) CallNotifier.cancelIncoming(context);
        if (action == null || callId == null || !callId.equals(CallSession.currentId())) return;
        switch (action) {
            case ACTION_DECLINE:
                if (CallPlugin.listening()) CallPlugin.emit(CallPlugin.event(callId, "reject"), true);
                else CallBackend.shared(context).end(callId, "rejected");
                break;
            case ACTION_HANGUP:
                if (CallPlugin.listening()) CallPlugin.emit(CallPlugin.event(callId, "hangup"), true);
                else CallForegroundService.leaveAndEnd(context);
                break;
            case ACTION_MUTE:
                CallPlugin.emit(CallPlugin.event(callId, "mute").put("muted",
                    intent.getBooleanExtra(EXTRA_MUTED, false)), false);
                break;
            default:
                break;
        }
    }
}
