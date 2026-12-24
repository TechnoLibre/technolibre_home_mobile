package ca.erplibre.home.media;

import android.app.Activity;
import android.app.KeyguardManager;

import androidx.annotation.RequiresApi;

/**
 * Asks Android to dismiss the keyguard for a media tag (TagLock, mode
 * UNLOCK): a swipe-only lock goes at once, a PIN, pattern or password
 * shows its prompt over the activity. requestDismissKeyguard and its
 * callback are API 26 and later, so this class is reached only when
 * Build.VERSION.SDK_INT is 26 or more, and MediaTagActivity names it in no
 * signature. Android posts the callback on the activity's main looper; a
 * success, a cancel and an error become TagLock's three answers.
 */
@RequiresApi(26)
final class KeyguardAsk {

    private KeyguardAsk() {}

    /** Requests the dismissal of km's keyguard for activity; reply gets one answer. */
    static void ask(Activity activity, KeyguardManager km, TagLock.Reply reply) {
        km.requestDismissKeyguard(activity, new KeyguardManager.KeyguardDismissCallback() {
            @Override
            public void onDismissSucceeded() {
                reply.answer(TagLock.Answer.DISMISSED);
            }

            @Override
            public void onDismissCancelled() {
                reply.answer(TagLock.Answer.CANCELLED);
            }

            @Override
            public void onDismissError() {
                reply.answer(TagLock.Answer.ERROR);
            }
        });
    }
}
