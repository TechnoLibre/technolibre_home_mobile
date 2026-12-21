import type { Finding } from "./findings";
import { readNetworkFindings } from "./network_check";
import { SecurityFindingsPage } from "./security_findings_page";

/**
 * Options › Sécurité › Réseau : the findings of network_check.ts (the
 * Wi-Fi the phone is on, VPN, private DNS, proxy, user certificate
 * authorities, this build's network config) on a page of findings, read
 * from the phone at mount and at each return to the app. Below Android 12
 * the Wi-Fi line offers to grant location, which its scan results need.
 */
export class OptionsSecurityNetworkComponent extends SecurityFindingsPage {
    get prefix(): string {
        return "security.network";
    }

    get pageId(): string {
        return "options-security-network-component";
    }

    protected readOnce(): Promise<Finding[] | null> {
        return readNetworkFindings(new Date(), (key, params) => this.t(key, params));
    }
}
