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
 * back; with `packageName`, the unknown sources screen and an app's
 * settings page (`app_details`) open on that app's own page when Android
 * has one; `app_details` without `packageName` opens this app's own page.
 * It rejects `bad_screen` for a screen it does not know and `no_settings` when no screen opens.
 *
 * startPhoneScan begins the scan of the phone's own TCP ports, 1 to 65535
 * on the loopback and on the phone's Wi-Fi address, and resolves its state
 * at once; it rejects `busy` while another scan, or the SSH discovery,
 * runs. getWifiTarget reads the Wi-Fi network a local network scan would
 * cover; startLanScan begins that scan on the network the user confirmed,
 * given back as the target's `cidr`, `gateway` and `network`, and rejects
 * `bad_mode`, `no_wifi`, `subnet_too_large`, `no_hosts`, `network_changed`
 * (the phone is on another network now, even one with the same subnet) or
 * `busy`.
 * Both reject `not_started` when Android refuses the scan service.
 *
 * A scan runs in a foreground service and goes on when the page closes or
 * the app leaves the screen; getScanCapabilities says `scanService: false`
 * for a build without that service, where a scan runs only while the app
 * is on screen. getScan reads the last state of a kind, kept across
 * restarts of the app, and the kind running now; it rejects `bad_kind`.
 * cancelScan asks the running scan to stop. leaveScan tells that the page
 * showing the scan closes: without the scan service the scan then ends
 * interrupted (`left_page`); with it, nothing changes. Each change of
 * state comes as the event `scanProgress`, the progress at most four times
 * a second.
 *
 * getAppAudit reads the installed apps the visibility gate shows, with
 * their powerful access, their sensitive permissions, where they come from
 * and when they were last used; it rejects `read_failed`.
 *
 * getAllPackages reads whether the build declares QUERY_ALL_PACKAGES, the
 * option « See every installed app » that stops its use, and the visibility
 * that results; setAllPackages stores the option and answers the same, or
 * rejects `bad_value`.
 *
 * checkDeviceChanges compares the phone's security settings with the last
 * check, posts « Alertes de sécurité » for the risky changes and answers
 * the queue of changes not yet written in the log (`baseline` true when
 * there was no earlier check to compare with); it rejects `read_failed`.
 * ackDeviceChanges removes the changes written from that queue, and
 * `dropped` from the count of those it left out; it rejects `bad_value`.
 * A daily native job runs the same check while the app is closed.
 * setAlertTexts gives the alerts their texts in the app's language;
 * getAlertState reads whether the app's notifications are on and whether
 * the alert channel is turned off.
 *
 * getHibp reads whether the build keeps the leaked password check (false
 * in a -PnoHibp build) and its option, on by default; setHibp stores the
 * option and answers the same, or rejects `bad_value`. pwnedRange fetches
 * from Have I Been Pwned the hash suffixes of a 5-character SHA-1 prefix,
 * the only part of a hash that leaves the phone; native refuses, in this
 * order, `removed`, `option_off` and `bad_prefix`, then rejects
 * `rate_limited`, `unreachable` or `failed`.
 */

/** DevicePolicyManager.getStorageEncryptionStatus as a word. */
export type EncryptionState = "per_user" | "active" | "default_key" | "inactive" | "activating" | "unsupported";

export interface InstallerApp {
    packageName: string;
    /** Null when Android gives the app no label. */
    label: string | null;
}

/**
 * How much of the installed apps native sees: `full` (every app), or only
 * the launcher apps because Android refused QUERY_ALL_PACKAGES (`partial`),
 * the user turned « See every installed app » off (`option_off`) or the
 * build left the permission out (`removed`).
 */
export type PackageVisibilityMode = "full" | "partial" | "option_off" | "removed";

/** The QUERY_ALL_PACKAGES permission, the option that stops its use, and what native sees. */
export interface AllPackages {
    /** False in a -PnoQueryAllPackages build. */
    inBuild: boolean;
    /** « See every installed app », on by default. */
    option: boolean;
    visibility: PackageVisibilityMode;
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
    visibility: PackageVisibilityMode;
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
    /** SHA-256 of its DER encoding, lowercase hex; null when it could not be encoded. */
    sha256: string | null;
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
    | "device_info"
    | "app_details"
    | "usage_access";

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

/** One open port of a host of the local network, with the risk rule it meets. */
export interface LanPort {
    port: number;
    service: string | null;
    rule: ScanRule | null;
}

/** A host of the local network that answered, or announced a name over mDNS. */
export interface LanHost {
    /** Dotted IPv4. */
    address: string;
    /** The names it announced over mDNS. */
    names: string[];
    /** It is the network's gateway. */
    gateway: boolean;
    /** Its open ports, ascending. */
    ports: LanPort[];
}

/** The result of a local network scan. */
export interface LanResult {
    cidr: string;
    gateway: string | null;
    ssid: string | null;
    /** The hosts found, ascending by address. */
    hosts: LanHost[];
    /** Names announced over mDNS without an address in the subnet. */
    otherNames: string[];
}

/** Why a local network scan cannot run on the current network. */
export type LanRefusal = "no_wifi" | "subnet_too_large" | "no_hosts";

/** The two local network scans: the risky services of each address, or every port of each host found. */
export type LanMode = "risky" | "all";

/** What a local network scan would cover, read before the user confirms it. */
export interface WifiTarget {
    /** A Wi-Fi network without VPN or cellular is up, with an IPv4 address. */
    wifi: boolean;
    /** The subnet, "192.0.2.0/24". */
    cidr: string | null;
    /** The phone's address on it. */
    address: string | null;
    prefix: number | null;
    gateway: string | null;
    /**
     * The handle of the Android network, which each connection gets anew:
     * a start gives it back so that another network on the same subnet is
     * refused. Null without Wi-Fi.
     */
    network: string | null;
    /** The network's name; null without the location permission. */
    ssid: string | null;
    /** The location permission the name needs is not granted. */
    needsPermission: boolean;
    locationOff: boolean | null;
    /** The addresses of the subnet, network and broadcast included. */
    addressCount: number | null;
    /** The addresses the scan probes: all but the network, the broadcast and the phone. */
    hostCount: number | null;
    refusal: LanRefusal | null;
    /** The longest times, in milliseconds: the risky scan, and the every-port phase per host found. */
    estimates: { riskyMs: number; perHostAllMs: number } | null;
}

/** The network the user confirmed, as getWifiTarget named it: what a scan start gives back. */
export interface ConfirmedNetwork {
    cidr: string;
    gateway: string | null;
    network: string;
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
    /** The result of a local network scan: the hosts found so far while it runs. */
    lan: LanResult | null;
}

/**
 * A powerful access an app holds: an accessibility service, notification
 * access, device admin, drawing over the other apps, the default SMS app or
 * dialer, a VPN service.
 */
export type AuditAccess =
    | "accessibility"
    | "notifications"
    | "device_admin"
    | "overlay"
    | "default_sms"
    | "default_dialer"
    | "vpn";

/**
 * Where an app comes from: a known store, a package installer or another
 * app (`sideload`), the system image, a source the app does not know, or
 * `hidden` when the visibility gate hides the app, its source then unread.
 */
export type AuditSource = "store" | "sideload" | "system" | "unknown" | "hidden";

/** One installed app of the audit. */
export interface AuditApp {
    packageName: string;
    /** Null when Android gives no label, or the gate hides the app. */
    label: string | null;
    system: boolean;
    source: AuditSource;
    /** The package that installed it, and the one that asked for the install; null when unknown. */
    installer: string | null;
    initiator: string | null;
    accesses: AuditAccess[];
    /** The groups of its granted sensitive permissions: microphone, camera, location… */
    sensitive: string[];
    /** Epoch milliseconds of its last use over the last 90 days, 0 when unused; null when usage is unread. */
    lastUsedMs: number | null;
    /** Epoch milliseconds of its first install; null when the gate hides it. */
    firstInstallMs: number | null;
}

/** The installed apps and their powerful access, as getAppAudit reads them. */
export interface AppAudit {
    visibility: PackageVisibilityMode;
    /** The user granted usage access. */
    usageAccess: boolean;
    /** Usage access is granted and Android gave usage entries. */
    usageRead: boolean;
    /** The accesses whose list Android refused to give. */
    unreadAccesses: AuditAccess[];
    apps: AuditApp[];
}

/** A phone change between two checks that raises an alert and is logged « À corriger ». */
export type RiskyChangeKind =
    | "usb_debugging_on"
    | "wireless_debugging_on"
    | "screen_lock_removed"
    | "unknown_sources_on"
    | "installer_added"
    | "accessibility_added"
    | "notification_listener_added"
    | "device_admin_added"
    | "user_ca_added"
    | "user_ca_changed";

/** The risky kinds, in the order native lists its changes. */
export const RISKY_CHANGE_KINDS: readonly RiskyChangeKind[] = [
    "usb_debugging_on", "wireless_debugging_on", "screen_lock_removed", "unknown_sources_on",
    "installer_added", "accessibility_added", "notification_listener_added", "device_admin_added",
    "user_ca_added", "user_ca_changed",
];

/** Every phone change: a risky one, or its counterpart, logged without alert. */
export type DeviceChangeKind =
    | RiskyChangeKind
    | "usb_debugging_off"
    | "wireless_debugging_off"
    | "screen_lock_set"
    | "unknown_sources_off"
    | "installer_removed"
    | "accessibility_removed"
    | "notification_listener_removed"
    | "device_admin_removed"
    | "user_ca_removed";

/** One phone change, as native queued it. */
export interface DeviceChange {
    /** `<at>:<kind>:<packageName or empty>`. */
    id: string;
    /** When the check found it, epoch ms. */
    at: number;
    kind: DeviceChangeKind;
    /** The app the change is about; null for a setting of the phone. */
    packageName: string | null;
    /** The app's label, when native sees it. */
    label: string | null;
    risky: boolean;
}

export interface DeviceChanges {
    /** True when no earlier check existed: this one is stored as the reference, without change. */
    baseline: boolean;
    /** The changes not yet written in the log, oldest first. */
    pending: DeviceChange[];
    /** The changes the queue left out once full. */
    dropped: number;
}

/** The alerts' texts in the app's language; `{app}` in a title is replaced by the app's name. */
export interface AlertTexts {
    channelName: string;
    channelDescription: string;
    summary: string;
    titles: Record<RiskyChangeKind, string>;
}

/** The leaked password check: kept by the build, and the option that turns it off. */
export interface HibpState {
    /** False in a -PnoHibp build. */
    inBuild: boolean;
    option: boolean;
}

export interface SecurityPluginInterface {
    getDeviceCheck(): Promise<DeviceCheck>;
    getNetworkCheck(): Promise<NetworkCheck>;
    probeServer(o: { url: string; timeoutMs?: number }): Promise<ServerProbe>;
    getAppCheck(): Promise<AppCheck>;
    openSettings(o: { screen: SettingsScreen; packageName?: string }): Promise<void>;
    startPhoneScan(): Promise<{ scan: ScanState }>;
    getWifiTarget(): Promise<WifiTarget>;
    startLanScan(o: { mode: LanMode } & ConfirmedNetwork): Promise<{ scan: ScanState }>;
    getScanCapabilities(): Promise<{ scanService: boolean }>;
    getScan(o: { kind: ScanKind }): Promise<{ scan: ScanState | null; running: ScanKind | null }>;
    cancelScan(): Promise<void>;
    leaveScan(): Promise<void>;
    getAllPackages(): Promise<AllPackages>;
    setAllPackages(o: { on: boolean }): Promise<AllPackages>;
    getAppAudit(): Promise<AppAudit>;
    checkDeviceChanges(): Promise<DeviceChanges>;
    ackDeviceChanges(o: { ids: string[]; dropped: number }): Promise<void>;
    setAlertTexts(o: AlertTexts): Promise<void>;
    getAlertState(): Promise<{ notificationsEnabled: boolean; channelBlocked: boolean }>;
    getHibp(): Promise<HibpState>;
    setHibp(o: { on: boolean }): Promise<HibpState>;
    pwnedRange(o: { prefix: string }): Promise<{ body: string }>;
    addListener(event: "scanProgress", fn: (s: ScanState) => void): Promise<PluginListenerHandle>;
}

export const SecurityPlugin = registerPlugin<SecurityPluginInterface>("SecurityPlugin");
