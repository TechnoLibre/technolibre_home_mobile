import { readFindings } from "./device_check";
import type { Finding } from "./findings";
import { SecurityFindingsPage } from "./security_findings_page";

export { STATUS_ICONS } from "./security_findings_page";

/**
 * Options › Sécurité › Bilan de l'appareil: the findings of
 * device_check.ts (screen lock, encryption, patch, bootloader, debugging,
 * unknown sources, root) on a page of findings, read from the phone at
 * mount and at each return to the app.
 */
export class OptionsSecurityDeviceComponent extends SecurityFindingsPage {
    get prefix(): string {
        return "security.device";
    }

    get pageId(): string {
        return "options-security-device-component";
    }

    protected readOnce(): Promise<Finding[] | null> {
        return readFindings(new Date(), (key, params) => this.t(key, params));
    }
}
