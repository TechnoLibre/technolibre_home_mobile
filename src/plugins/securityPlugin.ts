import { registerPlugin } from "@capacitor/core";

/**
 * Bridge to the native SecurityPlugin: the phone's security settings, read
 * once per call without any permission, and the settings screen that fixes
 * each of them.
 *
 * getDeviceCheck and getNetworkCheck reject `read_failed` when native
 * cannot read. A null field is one Android does not give on this phone or
 * this version.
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

/**
 * The security of the Wi-Fi network the phone is on: open, owe (Enhanced
 * Open, encrypted without a password), wep, wpa (WPA alone), psk (WPA or
 * WPA2 personal), sae (WPA3 personal), enterprise (EAP, WPA3-Enterprise,
 * Passpoint), wapi, dpp (Easy Connect).
 */
export type WifiSecurity = "open" | "owe" | "wep" | "wpa" | "psk" | "sae" | "enterprise" | "wapi" | "dpp";

export interface WifiCheck {
    /** A network with the Wi-Fi transport is up. */
    connected: boolean;
    security: WifiSecurity | null;
    /** "connection" from Android 12, "scan" below (the access point's scan result). */
    source: "connection" | "scan" | null;
    /** Below Android 12: the location permission the scan results need is not granted. */
    needsPermission: boolean;
    /** Location turned off, read below Android 12 from Android 9; null when not read. */
    locationOff: boolean | null;
}

export interface PrivateDnsCheck {
    /** Android 9 and later. */
    supported: boolean;
    /** The chosen mode: "opportunistic" is Android's « Automatic ». */
    mode: "off" | "opportunistic" | "hostname" | null;
    /** The provider's host name, in hostname mode. */
    specifier: string | null;
    /** DNS over TLS in use on the active network. */
    active: boolean | null;
    /** The provider the active network uses, in hostname mode. */
    serverName: string | null;
}

export interface ProxyCheck {
    /** null when unreadable. */
    set: boolean | null;
    host: string | null;
    port: number | null;
    /** The URL of an automatic configuration (PAC) file. */
    pac: string | null;
}

export interface UserCa {
    /** The certificate's CN, else its O, else its whole subject. */
    subject: string | null;
    /** Expiry, in epoch milliseconds. */
    notAfter: number | null;
}

export interface NetworkCheck {
    sdk: number;
    wifi: WifiCheck;
    privateDns: PrivateDnsCheck;
    /** A network with the VPN transport is up. */
    vpn: boolean | null;
    proxy: ProxyCheck;
    /** The certificate authorities the user installed (AndroidCAStore « user: »). */
    userCas: { readable: boolean; certs: UserCa[] };
    /** This build: cleartext let through by its network config, user CAs trusted (bench build). */
    app: { cleartext: boolean | null; trustsUserCa: boolean };
}

/** The settings screens openSettings accepts. */
export type SettingsScreen =
    | "screen_lock"
    | "security"
    | "developer"
    | "unknown_sources"
    | "system_update"
    | "wifi"
    | "vpn"
    | "private_dns"
    | "user_credentials"
    | "location";

export interface SecurityPluginInterface {
    getDeviceCheck(): Promise<DeviceCheck>;
    getNetworkCheck(): Promise<NetworkCheck>;
    openSettings(o: { screen: SettingsScreen; packageName?: string }): Promise<void>;
}

export const SecurityPlugin = registerPlugin<SecurityPluginInterface>("SecurityPlugin");
