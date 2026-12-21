import { readAppFindings } from "./app_check";
import type { Finding } from "./findings";
import { SecurityFindingsPage } from "./security_findings_page";

/**
 * Options › Sécurité › Sécurité de l'appli ERPLibre: the findings of
 * app_check.ts (encrypted database, biometric lock, backup, ntfy topics,
 * how the accounts sign in, developer mode) on a page of findings, read
 * at mount and at each return to the app.
 */
export class OptionsSecurityAppComponent extends SecurityFindingsPage {
    get prefix(): string {
        return "security.app";
    }

    get pageId(): string {
        return "options-security-app-component";
    }

    protected readOnce(): Promise<Finding[] | null> {
        return readAppFindings({
            isDatabaseEncrypted: () => this.databaseService.isEncrypted(),
            getApps: () => this.appService.getApps(),
        });
    }
}
