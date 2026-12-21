import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import { countFindings, readFindings } from "./device_check";
import type { CheckStatus, Finding } from "./device_check";
import { SECURITY_ROUTE } from "./options_security_component";

/** The glyph before a status word; aria-hidden, the word carries the meaning. */
export const STATUS_ICONS: Record<CheckStatus, string> = { ok: "✓", fix: "⚠", unknown: "?" };

/**
 * Options › Sécurité › Bilan de l'appareil: one card per finding of
 * device_check.ts, each with its title, its status as an icon and a word
 * (OK, À corriger, Inconnu), the text that explains it and, when Android
 * has a screen for it, a button that opens it: « Corriger » for a finding
 * to fix, « Vérifier » for an unknown one. A finding may also link to an
 * in-app guide. The score line above the cards counts each status.
 *
 * On a native platform the page reads at mount and again at each App
 * resume, so a setting changed in Android shows on return; a re-read keeps
 * the cards until it answers, and a failed one keeps them. A first read
 * that fails says so; off Android nothing is read and the page says the
 * check runs on the phone. A screen that does not open leaves a line under
 * its button until the next one; the live region says the score, a
 * failure, or a screen not opened.
 */
export class OptionsSecurityDeviceComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-device-component" class="guide security">
      <HeadingComponent title="t('security.device.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.device.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t('security.device.native_only')"/>
        <p t-elif="state.findings === undefined" class="guide__muted security__reading" t-esc="t('security.device.reading')"/>
        <p t-elif="state.findings === null" class="guide__error security__failed" t-esc="t('security.device.failed')"/>
        <t t-else="">
          <p class="security__score" t-esc="score"/>
          <ul class="guide__checks security__findings">
            <li t-foreach="state.findings" t-as="f" t-key="f.id" class="guide__check security__finding"
                t-att-data-finding="f.id" t-att-data-status="f.status" t-att-aria-labelledby="headingId(f)">
              <h2 class="security__finding-title" t-att-id="headingId(f)" t-esc="t('security.device.' + f.id + '.title')"/>
              <p class="guide__badge security__status" t-att-data-status="f.status">
                <span class="security__status-icon" aria-hidden="true" t-esc="icon(f.status)"/>
                <t t-esc="t('security.status.' + f.status)"/>
              </p>
              <p class="security__finding-text" t-esc="t(f.textKey, f.textParams)"/>
              <button t-if="showFix(f)" type="button" class="guide__action security__fix"
                      t-att-class="{ 'guide__go': f.status === 'fix' }" t-att-data-fix="f.id"
                      t-on-click="() => this.fix(f)">
                <t t-esc="t(f.status === 'fix' ? 'security.device.fix' : 'security.device.verify')"/>
                <span class="sr-only" t-esc="' : ' + t('security.device.' + f.id + '.title')"/>
                <span aria-hidden="true"> ›</span>
              </button>
              <p t-if="state.fixFailed === f.id" class="guide__error" t-esc="t('security.device.fix_failed')"/>
              <button t-if="f.link" type="button" class="guide__action security__link" t-att-data-link="f.id"
                      t-on-click="() => this.navigate(f.link.url)">
                <t t-esc="t(f.link.labelKey)"/> <span aria-hidden="true">›</span>
              </button>
            </li>
          </ul>
        </t>
        <p class="sr-only" role="status" t-esc="live"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent };

    private unmounted = false;
    private removeResume: (() => void) | null = null;

    setup(): void {
        const native = Capacitor.isNativePlatform();
        this.state = useState({
            // undefined while the first read runs, null when it failed
            findings: (native ? undefined : null) as Finding[] | null | undefined,
            fixFailed: null as string | null,
        });
        onMounted(() => {
            if (!native) return;
            void this.read(true);
            App.addListener("resume", () => void this.read(false)).then(
                (handle) => {
                    if (this.unmounted) void handle.remove();
                    else this.removeResume = () => void handle.remove();
                },
                (e) => console.warn("[security device] resume not watched:", e),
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
        const findings = await readFindings(new Date(), (key, params) => this.t(key, params));
        if (this.unmounted) return;
        if (findings || first) this.state.findings = findings;
    }

    get score(): string {
        return this.t("security.device.score", { ...countFindings(this.state.findings ?? []) });
    }

    /** What the live region says: a screen not opened, else the score or the failure. */
    get live(): string {
        if (this.state.fixFailed) return this.t("security.device.fix_failed");
        if (this.state.findings === null && this.native) return this.t("security.device.failed");
        return this.state.findings ? this.score : "";
    }

    headingId(f: Finding): string {
        return `security-finding-${f.id}`;
    }

    icon(status: CheckStatus): string {
        return STATUS_ICONS[status];
    }

    /** A button for a finding that is not OK and has a settings screen. */
    showFix(f: Finding): boolean {
        return f.status !== "ok" && !!f.fix;
    }

    /** Opens the finding's settings screen; a refusal leaves a line under its button. */
    async fix(f: Finding): Promise<void> {
        if (!f.fix) return;
        this.state.fixFailed = null;
        try {
            await SecurityPlugin.openSettings({ ...f.fix });
        } catch (e) {
            if (this.unmounted) return;
            console.warn("[security device] settings not opened:", e);
            this.state.fixFailed = f.id;
        }
    }
}
