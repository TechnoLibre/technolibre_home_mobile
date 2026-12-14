/** localStorage key: the Maps screen offers its lock while a track records. */
export const MAP_LOCK_ENABLED_KEY = "map.lock.enabled";
/** localStorage key: the lock drops when the screen goes to sleep. */
export const MAP_LOCK_RELEASE_ON_SLEEP_KEY = "map.lock.releaseOnSleep";

export interface MapLockSettings {
    /** Off: no lock button and no overlay on the Maps screen. */
    enabled: boolean;
    /** Off: the lock stays on through sleep and drops only when the recording stops or the screen is left. */
    releaseOnSleep: boolean;
}

const KEYS: Record<keyof MapLockSettings, string> = {
    enabled: MAP_LOCK_ENABLED_KEY,
    releaseOnSleep: MAP_LOCK_RELEASE_ON_SLEEP_KEY,
};

/** Both switches; a switch never stored is on, any stored value but "false" reads on. */
export function getMapLockSettings(): MapLockSettings {
    return {
        enabled: localStorage.getItem(KEYS.enabled) !== "false",
        releaseOnSleep: localStorage.getItem(KEYS.releaseOnSleep) !== "false",
    };
}

/** Stores one switch as the string "true" or "false". */
export function setMapLockSetting(key: keyof MapLockSettings, on: boolean): void {
    localStorage.setItem(KEYS[key], on ? "true" : "false");
}
