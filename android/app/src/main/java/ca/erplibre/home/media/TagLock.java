package ca.erplibre.home.media;

/**
 * Whether a media tag touched on a locked phone runs at once or first asks
 * Android to unlock, for MediaTagActivity, which reads the mode with the
 * app closed. The mode is the string under KEY in the player's prefs
 * (PlayerPrefs), written by MediaPlayerPlugin.setTagLock: PLAY runs the
 * tag over the lock screen and the phone stays locked; UNLOCK asks for the
 * keyguard's dismissal and runs the tag only once it is gone. No value, or
 * a value this version does not know, reads as PLAY. No Android type.
 *
 * gate decides for every action alike (an album, one song, play/pause,
 * next, previous, volume). An unlocked phone, or PLAY, runs at once.
 * UNLOCK on a locked phone asks the Keyguard (a PIN, pattern or password
 * prompt, or none for a swipe-only lock) and runs on its DISMISSED answer
 * only. CANCELLED (the person closed the prompt) runs nothing and says
 * nothing: the person knows what they did. ERROR, or a keyguard that
 * cannot be asked (API 24 and 25, before requestDismissKeyguard), runs
 * nothing and says UNLOCK_FIRST, a message asking to unlock then touch the
 * tag again. Only the first answer counts.
 *
 * QR codes do not pass here: they are read by the app's own scanner, so
 * with the app open and the phone unlocked.
 */
final class TagLock {

    /** The key of the mode in the player's prefs. */
    static final String KEY = "tag_lock";
    /** Plays on a locked phone without unlocking it: the default. */
    static final String PLAY = "play";
    /** Asks to unlock a locked phone first, and runs only once unlocked. */
    static final String UNLOCK = "unlock";
    /** The PlayerStrings key of the message said when the phone stays locked without the person's refusal. */
    static final String UNLOCK_FIRST = "tag_unlock_first";

    /** The keyguard's answer to a dismissal request. */
    enum Answer { DISMISSED, CANCELLED, ERROR }

    /** Receives the keyguard's answer. */
    interface Reply {
        void answer(Answer a);
    }

    /** The phone's keyguard as gate reads it. */
    interface Keyguard {
        /** Whether the keyguard shows, a swipe-only one included. */
        boolean locked();

        /** Whether ask can be called (requestDismissKeyguard, API 26 and later). */
        boolean canAsk();

        /** Asks the keyguard to go; reply gets its answer later, on the main looper. */
        void ask(Reply reply);
    }

    /** What gate leads to, exactly one of the three once per gate. */
    interface Outcome {
        /** Runs the tag's action. */
        void run();

        /** The phone stays locked without the person's refusal: say UNLOCK_FIRST, run nothing. */
        void unlockFirst();

        /** The person closed the unlock prompt: run nothing, say nothing. */
        void cancelled();
    }

    private TagLock() {}

    /** Whether mode is PLAY or UNLOCK. */
    static boolean isMode(String mode) {
        return PLAY.equals(mode) || UNLOCK.equals(mode);
    }

    /** The stored mode; PLAY when none was stored or the value is unknown. */
    static String read(PlayerPrefs.Backing b) {
        String mode = b.get(KEY);
        return UNLOCK.equals(mode) ? UNLOCK : PLAY;
    }

    /** Stores mode; throws IllegalArgumentException, writing nothing, for another value. */
    static void write(PlayerPrefs.Backing b, String mode) {
        if (!isMode(mode)) throw new IllegalArgumentException("invalid_arguments");
        b.put(KEY, mode);
    }

    /** Leads to the outcome of mode on keyguard, as the class comment says. */
    static void gate(String mode, Keyguard keyguard, Outcome outcome) {
        if (!UNLOCK.equals(mode) || !keyguard.locked()) {
            outcome.run();
            return;
        }
        if (!keyguard.canAsk()) {
            outcome.unlockFirst();
            return;
        }
        keyguard.ask(new Reply() {
            private boolean answered;

            @Override
            public void answer(Answer a) {
                if (answered) return;
                answered = true;
                switch (a) {
                    case DISMISSED:
                        outcome.run();
                        return;
                    case CANCELLED:
                        outcome.cancelled();
                        return;
                    case ERROR:
                    default:
                        outcome.unlockFirst();
                }
            }
        });
    }
}
