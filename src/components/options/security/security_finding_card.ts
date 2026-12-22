import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { CheckStatus, Finding } from "./findings";

/** The glyph before a status word; aria-hidden, the word carries the meaning. */
export const STATUS_ICONS: Record<CheckStatus, string> = { ok: "✓", fix: "⚠", unknown: "?", review: "•" };

/**
 * One finding as a card of a security page: its title, its status as an
 * icon and a word (OK, À corriger, Inconnu, À examiner), the text that
 * explains it and its actions. « Corriger › » opens the settings screen of
 * a finding to fix or to review, « Vérifier › » the screen of an unknown
 * finding or of an OK one marked `verify`; only a finding to fix makes it
 * the main button; « Autoriser la localisation › » asks for the permission
 * the finding needs; a link opens an in-app page, as the main button when
 * it is the only way to fix the finding. Each button carries the card's
 * title for a screen reader.
 *
 * Props: `finding`; `title`, already translated; `level`, the heading
 * level of the title, 2 by default, 3 under a page's own h2 (a server);
 * `scope`, which makes the heading id unique when a page lists the same
 * finding for several servers; `fixFailed` and `grantFailed`, which show
 * the line under their button; `onFix` and `onGrant`, called with the
 * finding. A page that offers neither leaves them out, and the buttons
 * never show.
 */
export class SecurityFindingCard extends EnhancedComponent {
    static template = xml`
    <li class="guide__check security__finding" t-att-data-finding="f.id" t-att-data-status="f.status"
        t-att-aria-labelledby="headingId">
      <h3 t-if="props.level === 3" class="security__finding-title" t-att-id="headingId" t-esc="props.title"/>
      <h2 t-else="" class="security__finding-title" t-att-id="headingId" t-esc="props.title"/>
      <p class="guide__badge security__status" t-att-data-status="f.status">
        <span class="security__status-icon" aria-hidden="true" t-esc="icon"/>
        <t t-esc="t('security.status.' + f.status)"/>
      </p>
      <p class="security__finding-text" t-esc="t(f.textKey, f.textParams)"/>
      <button t-if="showFix" type="button" class="guide__action security__fix"
              t-att-class="{ 'guide__go': f.status === 'fix' }" t-att-data-fix="f.id"
              t-on-click="() => this.props.onFix(f)">
        <t t-esc="t(f.status === 'fix' or f.status === 'review' ? 'security.finding.fix' : 'security.finding.verify')"/>
        <span class="sr-only" t-esc="' : ' + props.title"/>
        <span aria-hidden="true"> ›</span>
      </button>
      <p t-if="props.fixFailed" class="guide__error" t-esc="t('security.finding.fix_failed')"/>
      <button t-if="f.grant and props.onGrant" type="button" class="guide__action guide__go security__grant"
              t-att-data-grant="f.id" t-on-click="() => this.props.onGrant(f)">
        <t t-esc="t('security.finding.grant_location')"/>
        <span class="sr-only" t-esc="' : ' + props.title"/>
        <span aria-hidden="true"> ›</span>
      </button>
      <p t-if="props.grantFailed" class="guide__error" t-esc="t('security.finding.grant_failed')"/>
      <button t-if="f.link" type="button" class="guide__action security__link" t-att-data-link="f.id"
              t-att-class="{ 'guide__go': f.status === 'fix' and !showFix }"
              t-on-click="() => this.navigate(f.link.url)">
        <t t-esc="t(f.link.labelKey)"/> <span aria-hidden="true">›</span>
      </button>
    </li>
  `;

    get f(): Finding {
        return this.props.finding;
    }

    get headingId(): string {
        return this.props.scope ? `security-finding-${this.props.scope}-${this.f.id}` : `security-finding-${this.f.id}`;
    }

    get icon(): string {
        return STATUS_ICONS[this.f.status as CheckStatus];
    }

    /** A button for a finding with a settings screen that is not OK, or OK and marked `verify`. */
    get showFix(): boolean {
        return !!this.props.onFix && !!this.f.fix && (this.f.status !== "ok" || !!this.f.verify);
    }
}
