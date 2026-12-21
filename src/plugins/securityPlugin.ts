import { registerPlugin } from "@capacitor/core";

/**
 * Bridge to the native SecurityPlugin: the phone's security settings, read
 * once per call without any permission, and the settings screen that fixes
 * each of them.
 *
 * getDeviceCheck rejects `read_failed` when native cannot read. A null
 * field is one Android does not give on this phone or this version.
 *
 * openSettings starts the first settings screen that opens for `screen`
 * and resolves once it is started, without waiting for the user to come
 * back; with `packageName`, the unknown sources screen opens on that app's
 * own page when Android has one. It rejects `bad_screen` for a screen it
 * does not know and `no_settings` when no screen opens.
 */

/** DevicePolicyManager.getStorageEncryptionStatus as a word. */
export type EncryptionState = "per_user" | "active" | "default_key" | "inactive" | "activating" | "unsupported";

export interface InstallerApp {
    packageName: string;
    label: string;
}

export interface UnknownSources {
    /** "global" below Android 8 (one switch), "per_app" from Android 8. */
    scope: "global" | "per_app";
    /** The global switch; null for per_app or when unreadable. */
    allowed: boolean | null;
    /** Apps allowed to install other apps (per_app only). */
    apps: InstallerApp[];
    /** False when package visibility hid part of the apps (Android 11 and later). */
    complete: boolean;
    /** False when the read threw: nothing is known. */
    readable: boolean;
}

export interface RootHints {
    /** su binaries found at the known paths. */
    suPaths: string[];
    /** Build.TAGS holds test-keys: the system is signed with AOSP's public test keys. */
    testKeys: boolean;
}

export interface DeviceCheck {
    sdk: number;
    release: string;
    /** Build.VERSION.SECURITY_PATCH, "YYYY-MM-DD". */
    securityPatch: string | null;
    /** KeyguardManager.isDeviceSecure: a PIN, pattern or password. */
    screenLock: boolean | null;
    encryption: EncryptionState | null;
    developerOptions: boolean | null;
    usbDebugging: boolean | null;
    /** Android 11 and later only; null below. */
    wirelessDebugging: boolean | null;
    unknownSources: UnknownSources;
    root: RootHints;
}

/** The settings screens openSettings accepts. */
export type SettingsScreen = "screen_lock" | "security" | "developer" | "unknown_sources" | "system_update";

export interface SecurityPluginInterface {
    getDeviceCheck(): Promise<DeviceCheck>;
    openSettings(o: { screen: SettingsScreen; packageName?: string }): Promise<void>;
}

export const SecurityPlugin = registerPlugin<SecurityPluginInterface>("SecurityPlugin");
