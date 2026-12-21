/**
 * The stored « prevent sleep » choice (FLAG_KEEP_SCREEN_ON on the app
 * window) and its re-application at app start. The Options row writes the
 * key; the Options status and app boot read it.
 */

/** localStorage key of the screen-on flag, "true" when on. */
export const KEEP_AWAKE_STORAGE_KEY = "options.keepAwake.enabled";

/** The stored choice: "true" is on, anything else (absent included) is off.
 *  Reads localStorage unless a storage is given. */
export function storedKeepAwake(storage?: Pick<Storage, "getItem">): boolean {
    return (storage ?? localStorage).getItem(KEEP_AWAKE_STORAGE_KEY) === "true";
}

/**
 * Sets the flag again when the stored choice is on: the window starts
 * without it after each app start. A stored off leaves the window as it
 * is and never calls the plugin. Answers the state the plugin applied;
 * a rejected call is logged and answers false, so boot goes on.
 */
export async function restoreKeepAwakeAtBoot(
    port: { setEnabled(o: { enabled: boolean }): Promise<{ enabled: boolean }> },
    storage?: Pick<Storage, "getItem">,
): Promise<boolean> {
    if (!storedKeepAwake(storage)) return false;
    try {
        const r = await port.setEnabled({ enabled: true });
        return r.enabled;
    } catch (e) {
        console.warn("[keepAwake] restore at boot failed:", e);
        return false;
    }
}
