import { registerPlugin } from "@capacitor/core";

interface KeepAwakePluginApi {
    /** Toggle FLAG_KEEP_SCREEN_ON on the main activity. While enabled,
     *  the phone screen stays on indefinitely — useful when the phone
     *  is driving a Stream Deck and we don't want the screen timeout
     *  to dim the deck LCDs. */
    setEnabled(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
    isEnabled(): Promise<{ enabled: boolean }>;
    /** Sets this window's screen brightness: level clamped to 0..1, or
     *  null for the system value. Leaving the app leaves the brightness
     *  to the system. */
    setBrightness(opts: { level: number | null }): Promise<void>;
}

export const KeepAwakePlugin =
    registerPlugin<KeepAwakePluginApi>("KeepAwakePlugin");
