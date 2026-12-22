import { useState, xml } from "@odoo/owl";

import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { PackageVisibilityMode } from "../../../plugins/securityPlugin";
import { AUDIT_SECTIONS, SYSTEM_SECTION, auditTitle, buildAuditFindings, sectionOf, visibilityLine } from "./audit_check";
import type { AuditSection } from "./audit_check";
import { countFindings, countReview } from "./findings";
import type { Finding } from "./findings";
import { SecurityFindingCard } from "./security_finding_card";
import { SecurityFindingsPage } from "./security_findings_page";

/**
 * Options › Sécurité › Audit des applis: the installed apps and their
 * powerful access (audit_check.ts), read from the phone at mount and at
 * each return to the app, as every page of findings.
 *
 * Under the lead come the line that says the list is partial, with a
 * button to the option « See every installed app » when it is the cause,
 * then the score and the count « To review », then the four sections of
 * the installed apps, each with its heading and its cards, then the
 * system apps in a fold whose heading gives their count, opened at once
 * when one of them is to fix. « Corriger › » opens the app's settings
 * page, or the usage access screen. Each audit read goes to the security
 * log (ScanJournal.recordAudit), when the app has one.
 */
export class OptionsSecurityAuditComponent extends SecurityFindingsPage {
    static template = xml`
    <div t-att-id="pageId" class="guide security">
      <HeadingComponent title="t(prefix + '.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t(prefix + '.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t(prefix + '.native_only')"/>
        <p t-elif="state.findings === undefined" class="guide__muted security__reading" t-esc="t(prefix + '.reading')"/>
        <p t-elif="state.findings === null" class="guide__error security__failed" t-esc="t(prefix + '.failed')"/>
        <t t-else="">
          <t t-set="vis" t-value="visibility"/>
          <t t-if="vis">
            <p class="guide__muted security__visibility" t-esc="t(vis.key)"/>
            <button t-if="vis.link" type="button" class="guide__action security__link" data-visibility-open=""
                    t-on-click="() => this.navigate(vis.link)">
              <t t-esc="t('security.audit.visibility.open')"/> <span aria-hidden="true">›</span>
            </button>
          </t>
          <p class="security__score" t-esc="score"/>
          <p t-if="review" class="security__review-count" t-esc="t('security.review_count', { review })"/>
          <section t-foreach="sections" t-as="section" t-key="section" class="guide__section"
                   t-att-data-section="section" t-att-aria-labelledby="'security-audit-' + section">
            <h2 t-att-id="'security-audit-' + section" t-esc="t('security.audit.' + section + '.title')"/>
            <ul class="guide__checks security__findings">
              <SecurityFindingCard t-foreach="inSection(section)" t-as="f" t-key="f.id" finding="f" title="title(f)"
                                   level="3" scope="section" fixFailed="state.fixFailed === f.id" onFix.bind="fix"/>
            </ul>
          </section>
          <details class="guide__section security__system" t-att-data-section="systemSection" t-att-open="systemFix">
            <summary>
              <h2 id="security-audit-system" t-esc="t('security.audit.system.title', { count: systemCount })"/>
            </summary>
            <ul class="guide__checks security__findings">
              <SecurityFindingCard t-foreach="inSection(systemSection)" t-as="f" t-key="f.id" finding="f" title="title(f)"
                                   level="3" scope="systemSection" fixFailed="state.fixFailed === f.id" onFix.bind="fix"/>
            </ul>
          </details>
        </t>
        <p class="sr-only" role="status" t-esc="live"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, SecurityFindingCard };

    /** The visibility of the last audit read; null until one is. */
    private audit!: { visibility: PackageVisibilityMode | null };

    setup(): void {
        super.setup();
        this.audit = useState({ visibility: null as PackageVisibilityMode | null });
    }

    get prefix(): string {
        return "security.audit";
    }

    get pageId(): string {
        return "options-security-audit-component";
    }

    get sections(): readonly AuditSection[] {
        return AUDIT_SECTIONS;
    }

    get systemSection(): string {
        return SYSTEM_SECTION;
    }

    get visibility(): { key: string; link?: string } | null {
        return this.audit.visibility ? visibilityLine(this.audit.visibility) : null;
    }

    get review(): number {
        return countReview(this.state.findings ?? []);
    }

    /** The findings of one section, in the order audit_check.ts gives them. */
    inSection(section: string): Finding[] {
        return (this.state.findings ?? []).filter((f: Finding) => sectionOf(f.id) === section);
    }

    /** The system apps listed; the line that says there is none, or that the list is partial, is not one. */
    get systemCount(): number {
        return this.inSection(SYSTEM_SECTION).filter((f) => f.textParams?.app !== undefined).length;
    }

    /** A system app to fix opens the fold. */
    get systemFix(): boolean {
        return this.inSection(SYSTEM_SECTION).some((f) => f.status === "fix");
    }

    title(f: Finding): string {
        return auditTitle(f, (key, params) => this.t(key, params));
    }

    protected async readOnce(): Promise<Finding[] | null> {
        try {
            const audit = await SecurityPlugin.getAppAudit();
            if (!this.unmounted) this.audit.visibility = audit.visibility;
            const found = buildAuditFindings(audit, new Date(), (key, params) => this.t(key, params));
            const all = [...AUDIT_SECTIONS.flatMap((s) => found[s]), ...found[SYSTEM_SECTION]];
            // The journal writes an audit unless the last one, younger than a day,
            // saw the same accesses and fix count (auditEntry)
            void this.scanJournal?.recordAudit(audit, countFindings(all).fix);
            return all;
        } catch (e) {
            console.warn("[security] app audit unreadable:", e);
            return null;
        }
    }
}
