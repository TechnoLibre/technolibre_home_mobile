package ca.erplibre.home.nfc;

import android.content.pm.PackageManager;

import java.util.Collection;

/**
 * State of the {@code .NfcCardAlias} activity-alias, which holds the
 * NDEF_DISCOVERED filters on text, vCard and {@code geo:} cards for
 * {@code MainActivity}, from the NFC tool setting; pure, so it runs under
 * JUnit.
 *
 * <p>Android starts an app named by a card's Android Application Record,
 * which older cards carry, through NDEF_DISCOVERED, with the card's Tag,
 * only when one of its filters matches the card's first record; otherwise
 * it starts the launcher intent, which carries no card. The alias gives
 * those three kinds a filter while the tool is on. A card written with the
 * open-app marker reaches MainActivity through the marker's own filter. With the tool off it is disabled,
 * and the app claims no text, vCard or {@code geo:} card.
 *
 * <p>The manifest declares the alias enabled, the default of the tool
 * setting: tool on maps to {@link PackageManager#COMPONENT_ENABLED_STATE_DEFAULT},
 * the manifest's own state, so a fresh install and a tool left on need
 * no write.
 *
 * <p>Disabling a component removes every task whose root intent names it
 * ({@code DONT_KILL_APP} keeps the process, not the task): an app started
 * by a card through the alias would close at once. The disable therefore
 * waits while a task of the app has the alias for root.
 */
public final class NfcCardAlias {

    /** Class name of the alias; its package is the app's namespace. */
    public static final String CLASS_NAME = "ca.erplibre.home.NfcCardAlias";

    private NfcCardAlias() {}

    /**
     * @param toolOn the NFC tool setting
     * @return the {@code PackageManager} enabled state the alias takes
     */
    public static int stateFor(boolean toolOn) {
        return toolOn
            ? PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
            : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
    }

    /**
     * @param current {@code getComponentEnabledSetting} of the alias
     * @param toolOn the NFC tool setting
     * @return true when the alias must be set to {@link #stateFor}
     */
    public static boolean needsChange(int current, boolean toolOn) {
        return current != stateFor(toolOn);
    }

    /**
     * @param toolOn the NFC tool setting
     * @param rootClasses class names of the components the app's tasks
     *     were started through (each task's base intent)
     * @return true when the alias must stay as it is for now: the tool is
     *     off and a task has the alias for root, so disabling it would
     *     close that task
     */
    public static boolean mustWait(boolean toolOn, Collection<String> rootClasses) {
        return !toolOn && rootClasses.contains(CLASS_NAME);
    }
}
