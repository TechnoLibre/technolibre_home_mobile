import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import { countFindings } from "./findings";
import type { Finding } from "./findings";
import { SECURITY_ROUTE } from "./options_security_component";
import { SecurityFindingCard } from "./security_finding_card";

export { STATUS_ICONS } from "./security_finding_card";

/**
 * A page of findings under Options › Sécurité: one SecurityFindingCard per
 * finding, with its actions. « Corriger › » and « Vérifier › » open the
 * finding's settings screen; « Autoriser la localisation › » asks for the
 * permission a finding needs to be read, then reads again. The score line
 * above the cards counts each status.
 *
 * A subclass names its dictionary prefix (title, intro, native_only,
 * reading, failed and each <id>.title under it), its root id, and
 * `readOnce`, which gives the findings or null when the read failed.
 *
 * On a native platform the page reads at mount and again at each App
 * resume, so a setting changed in Android shows on return; a re-read keeps
 * the cards until it answers, and a failed one keeps them. A first read
 * that fails says so; off Android nothing is read and the page says the
 * check runs on the phone. A screen that does not open, or a permission
 * refused, leaves a line under its button until the next action; the live
 * region says that line, else the score or a failed read.
 */
export abstract class SecurityFindingsPage extends EnhancedComponent {
    static template = xml`
    <div t-att-id="pageId" class="guide security">
      <HeadingComponent title="t(prefix + '.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t(prefix + '.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t(prefix + '.native_only')"/>
        <p t-elif="state.findings === undefined" class="guide__muted security__reading" t-esc="t(prefix + '.reading')"/>
        <p t-elif="state.findings === null" class="guide__error security__failed" t-esc="t(prefix + '.failed')"/>
        <t t-else="">
          <p class="security__score" t-esc="score"/>
          <ul class="guide__checks security__findings">
            <SecurityFindingCard t-foreach="state.findings" t-as="f" t-key="f.id" finding="f" title="title(f)"
                                 fixFailed="state.fixFailed === f.id" grantFailed="state.grantFailed === f.id"
                                 onFix.bind="fix" onGrant.bind="grant"/>
          </ul>
        </t>
        <p class="sr-only" role="status" t-esc="live"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, SecurityFindingCard };

    /** The dictionary prefix of the page's texts and of its findings' titles. */
    abstract get prefix(): string;

    /** The id of the page's root element. */
    abstract get pageId(): string;

    /** Reads the findings once: null when the read failed. */
    protected abstract readOnce(): Promise<Finding[] | null>;

    protected unmounted = false;
    private removeResume: (() => void) | null = null;

    setup(): void {
        const native = Capacitor.isNativePlatform();
        this.state = useState({
            // undefined while the first read runs, null when it failed
            findings: (native ? undefined : null) as Finding[] | null | undefined,
            fixFailed: null as string | null,
            grantFailed: null as string | null,
        });
        onMounted(() => {
            if (!native) return;
            void this.read(true);
            App.addListener("resume", () => void this.read(false)).then(
                (handle) => {
                    if (this.unmounted) void handle.remove();
                    else this.removeResume = () => void handle.remove();
                },
                (e) => console.warn("[security] resume not watched:", e),
            );
        });
        onWillUnmount(() => {
            this.unmounted = true;
            this.removeResume?.();
            this.removeResume = null;
        });
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("security.title"), url: SECURITY_ROUTE },
        ];
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    /** Reads the findings; a failed re-read keeps the cards shown. */
    async read(first: boolean): Promise<void> {
        const findings = await this.readOnce();
        if (this.unmounted) return;
        if (findings || first) this.state.findings = findings;
    }

    get score(): string {
        return this.t("security.score", { ...countFindings(this.state.findings ?? []) });
    }

    /** What the live region says: a screen not opened or a permission refused, else the score or the failure. */
    get live(): string {
        if (this.state.fixFailed) return this.t("security.finding.fix_failed");
        if (this.state.grantFailed) return this.t("security.finding.grant_failed");
        if (this.state.findings === null && this.native) return this.t(`${this.prefix}.failed`);
        return this.state.findings ? this.score : "";
    }

    title(f: Finding): string {
        return this.t(`${this.prefix}.${f.id}.title`);
    }

    /** Opens the finding's settings screen; a refusal leaves a line under its button. */
    async fix(f: Finding): Promise<void> {
        if (!f.fix) return;
        this.state.fixFailed = null;
        this.state.grantFailed = null;
        try {
            await SecurityPlugin.openSettings({ ...f.fix });
        } catch (e) {
            if (this.unmounted) return;
            console.warn("[security] settings not opened:", e);
            this.state.fixFailed = f.id;
        }
    }

    /**
     * Asks for location through the Geolocation plugin, which owns it, then
     * reads again; a refusal, or a plugin that rejects (location turned off
     * on the device), leaves a line under the button.
     */
    async grant(f: Finding): Promise<void> {
        this.state.fixFailed = null;
        this.state.grantFailed = null;
        let granted = false;
        try {
            granted = (await Geolocation.requestPermissions()).location === "granted";
        } catch (e) {
            console.warn("[security] location not granted:", e);
        }
        if (this.unmounted) return;
        if (!granted) {
            this.state.grantFailed = f.id;
            return;
        }
        await this.read(false);
    }
}
