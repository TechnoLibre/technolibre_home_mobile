import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/**
 * Bridge to the native SecurityPlugin: the phone's security settings, read
 * once per call without any permission, and the settings screen that fixes
 * each of them.
 *
 * getDeviceCheck and getNetworkCheck reject `read_failed` when native
 * cannot read. A null field is one Android does not give on this phone or
 * this version.
 *
 * getAppCheck reads this app's own Android settings: whether the manifest
 * lets Android back its data up, and the API levels that decide what that
 * flag covers.
 *
 * probeServer probes one Odoo server's URL from the phone, sending no
 * cookie and no credential: its addresses, tried in turn until one answers,
 * all within a time budget; for https its certificate chain and whether
 * this app trusts it, then the status and a few headers of its login page. It sends no request over a chain the app refuses, or to a
 * host the certificate does not cover. It rejects `bad_url`, `unresolved`
 * (no address for the host), `unreachable`, `timeout`, `tls_failed` (no
 * certificate came) or `probe_failed`.
 *
 * openSettings starts the first settings screen that opens for `screen`
 * and resolves once it is started, without waiting for the user to come
 * back; with `packageName`, the unknown sources screen opens on that app's
 * own page when Android has one. It rejects `bad_screen` for a screen it
 * does not know and `no_settings` when no screen opens.
 *
 * startPhoneScan begins the scan of the phone's own TCP ports, 1 to 65535
 * on the loopback and on the phone's Wi-Fi address, and resolves its state
 * at once; it rejects `busy` while another scan, or the SSH discovery,
 * runs. The scan goes on when the page closes. getScan reads the last
 * state of a kind and the kind running now; it rejects `bad_kind`.
 * cancelScan asks the running scan to stop. Each change of state comes as
 * the event `scanProgress`, the progress at most four times a second.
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

export interface AppCheck {
    sdk: number;
    targetSdk: number;
    /** ApplicationInfo.FLAG_ALLOW_BACKUP: android:allowBackup of the manifest. */
    allowBackup: boolean;
}

/** One certificate of a server's chain, as probeServer reads it. */
export interface ProbeCertificate {
    /** Its CN, else its O, else its whole subject. */
    subject: string | null;
    /** The issuer's CN and, when it differs, its O in parentheses. */
    issuer: string | null;
    /** Validity, in epoch milliseconds. */
    notBefore: number;
    notAfter: number;
    /** It names itself as issuer and its own key signs it. */
    selfSigned: boolean;
}

export interface ProbeTls {
    /** The negotiated protocol ("TLSv1.3") and cipher suite; null when the handshake failed. */
    protocol: string | null;
    cipher: string | null;
    /**
     * This app's trust (its network security config) accepts the chain for
     * the host; null when it accepted the chain and the handshake failed
     * afterwards, a failure the trust did not cause.
     */
    trusted: boolean | null;
    /** Why that trust refused it, as Android words it. */
    trustError: string | null;
    /** Android's default verifier: the certificate covers the host; null when the handshake failed. */
    hostnameMatch: boolean | null;
    /** Leaf first. */
    chain: ProbeCertificate[];
    /** The leaf's subjectAltName DNS names and IP addresses. */
    san: string[];
}

export interface ServerProbe {
    scheme: "http" | "https";
    host: string;
    port: number;
    /** The host's addresses, as resolved by the phone. */
    addresses: string[];
    /** The address the probe reached: the first of `addresses` that answered. */
    address?: string | null;
    /** null for http. */
    tls: ProbeTls | null;
    /** The login page's answer: its status and the headers kept, lowercase names. */
    http: { status: number | null; headers: Record<string, string> } | null;
    /**
     * Why no answer was read: "untrusted", "hostname" and "handshake_failed"
     * (none asked), "timeout", "read_failed".
     */
    httpError: "untrusted" | "hostname" | "handshake_failed" | "timeout" | "read_failed" | null;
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
    | "location"
    | "device_info";

/** The scans SecurityPlugin runs, one at a time: the phone's own ports, the local network. */
export type ScanKind = "phone" | "lan_risky" | "lan_all";

/**
 * running, then the first terminal status: done, cancelled (the user
 * stopped it), interrupted (the network changed, or the process died),
 * failed. A terminal status whose `endedAt` is null is still stopping.
 */
export type ScanStatus = "running" | "done" | "cancelled" | "interrupted" | "failed";

/** "phone": the port answers on the loopback only; "network": on the phone's Wi-Fi address too. */
export type PortExposure = "phone" | "network";

/** The risk rule an open port meets; a port without one is listed « To review ». */
export type ScanRule = "ftp" | "telnet" | "smb" | "rtsp" | "mqtt" | "database" | "rdp" | "adb" | "vnc" | "odoo_http";

/** One open port of the phone. */
export interface PhonePort {
    port: number;
    /** The service usually behind the port; null for a port without a known name. */
    service: string | null;
    exposure: PortExposure;
    rule: ScanRule | null;
}

/** The result of a phone scan. */
export interface PhoneScanResult {
    /** The Wi-Fi part ran on the network it began on. */
    wifi: boolean;
    /** The Wi-Fi network or address changed during the scan: no port is reported as network. */
    wifiLost: boolean;
    /** Ascending by port. */
    ports: PhonePort[];
}

/** The phase of a local network scan: finding the hosts, then their ports. */
export type ScanPhase = "discovery" | "ports";

/** The state of one scan, as getScan and the scanProgress event give it. */
export interface ScanState {
    kind: ScanKind;
    status: ScanStatus;
    /** Why it failed or was interrupted (for instance "network_changed"); null otherwise. */
    failure: string | null;
    /** The confirmed subnet of a local network scan; null for the phone. */
    cidr: string | null;
    phase: ScanPhase | null;
    /** Epoch milliseconds. */
    startedAt: number;
    /** Set once the probes have ended; null while running or stopping. */
    endedAt: number | null;
    /** Probes done and their total, in the current phase. */
    done: number;
    total: number;
    /** The result of a phone scan, partial when the scan did not end done. */
    phone: PhoneScanResult | null;
    lan: null;
}

export interface SecurityPluginInterface {
    getDeviceCheck(): Promise<DeviceCheck>;
    getNetworkCheck(): Promise<NetworkCheck>;
    probeServer(o: { url: string; timeoutMs?: number }): Promise<ServerProbe>;
    getAppCheck(): Promise<AppCheck>;
    openSettings(o: { screen: SettingsScreen; packageName?: string }): Promise<void>;
    startPhoneScan(): Promise<{ scan: ScanState }>;
    getScan(o: { kind: ScanKind }): Promise<{ scan: ScanState | null; running: ScanKind | null }>;
    cancelScan(): Promise<void>;
    addListener(event: "scanProgress", fn: (s: ScanState) => void): Promise<PluginListenerHandle>;
}

export const SecurityPlugin = registerPlugin<SecurityPluginInterface>("SecurityPlugin");
