import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import type { ConfirmedNetwork } from "./securityPlugin";

/** A host discovered during a network scan. */
export interface ScannedHost {
    /** IPv4 address of the discovered machine. */
    host: string;
    /** Open port (always 22 for SSH). */
    port: number;
    /** SSH banner string, e.g. "SSH-2.0-OpenSSH_8.9p1". */
    banner: string;
    /** Reverse-DNS hostname, if the local network has PTR records (optional). */
    hostname?: string;
}

export interface NetworkInterfaceAddress {
    ip: string;
    family: "ipv4" | "ipv6";
    prefixLength: number;
}

export interface NetworkInterfaceInfo {
    name: string;
    displayName: string;
    up: boolean;
    loopback: boolean;
    mac: string;
    addresses: NetworkInterfaceAddress[];
}

interface NetworkScanPlugin {
    /**
     * Looks for SSH services (TCP 22) on the phone's own Wi-Fi subnet,
     * never mobile data or a VPN; every socket is bound to the Wi-Fi
     * network. `cidr`, `gateway` and `network` name the network the user
     * confirmed, as `SecurityPlugin.getWifiTarget()` gave them; another
     * current network is refused, even one on the same subnet. Fires
     * "hostFound" for each host found and resolves with
     * the full list when the scan ends. Rejects, with the code also as
     * the message: `no_wifi`, `subnet_too_large`, `no_hosts`,
     * `network_changed`, `busy` (another scan holds the shared lock) and
     * `bind_failed` (a socket could not be bound to the Wi-Fi network).
     */
    scan(opts: { timeoutMs?: number } & ConfirmedNetwork): Promise<{ hosts: ScannedHost[] }>;
    /** Cancel an in-progress scan. */
    cancelScan(): Promise<void>;
    /** Enumerate every network interface on the device with its IPs. */
    listInterfaces(): Promise<{ interfaces: NetworkInterfaceInfo[] }>;
    addListener(
        event: "hostFound",
        fn: (host: ScannedHost) => void
    ): Promise<PluginListenerHandle>;
}

export const NetworkScanPlugin = registerPlugin<NetworkScanPlugin>("NetworkScanPlugin");
