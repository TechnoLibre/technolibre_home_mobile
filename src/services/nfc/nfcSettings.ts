export type NfcSettingKey =
    | "tool"
    | "copy"
    | "templates"
    | "history"
    | "multiContent"
    | "lock"
    | "odooSource";

export type NfcSettings = Record<NfcSettingKey, boolean>;

const KEYS: NfcSettingKey[] = [
    "tool",
    "copy",
    "templates",
    "history",
    "multiContent",
    "lock",
    "odooSource",
];

const storageKey = (key: NfcSettingKey): string => `options.nfc.${key}`;

/**
 * Value of a switch never stored. Locking makes a card read-only for good,
 * so it stays off until turned on; every other function starts on.
 */
const DEFAULTS: NfcSettings = {
    tool: true,
    copy: true,
    templates: true,
    history: true,
    multiContent: true,
    lock: false,
    odooSource: true,
};

/** Reads every switch from localStorage; a switch never stored takes DEFAULTS.
 *  Only the keys of KEYS are read: any other options.nfc.* value in storage,
 *  such as a geoOpen mode, is ignored. */
export function getNfcSettings(): NfcSettings {
    const out = {} as NfcSettings;
    for (const key of KEYS) {
        const stored = localStorage.getItem(storageKey(key));
        out[key] = stored === null ? DEFAULTS[key] : stored !== "false";
    }
    return out;
}

/** Stores one switch as the string "true" or "false". */
export function setNfcSetting(key: NfcSettingKey, on: boolean): void {
    localStorage.setItem(storageKey(key), on ? "true" : "false");
}
