import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import type { OptionsIconName } from "../optionsIcons";

/** Options › Sécurité & appareil › Sécurité. */
export const SECURITY_ROUTE = "/options/security";

/** The best-practices guide, opened from the page's summary card and from its tool list. */
export const SECURITY_PRACTICES_ROUTE = "/options/security/practices";

/**
 * One entry of the page's tool list: the page it opens, its icon, its
 * title and the line under it, both dictionary keys.
 */
export interface SecurityTool {
    id: string;
    url: string;
    icon: OptionsIconName;
    titleKey: string;
    textKey: string;
}

/** The tools and guides, in display order. */
export const SECURITY_TOOLS: readonly SecurityTool[] = [
    {
        id: "practices",
        url: SECURITY_PRACTICES_ROUTE,
        icon: "license",
        titleKey: "security.practices.title",
        textKey: "security.tools.practices",
    },
];

/**
 * Options › Sécurité & appareil › Sécurité: a lead, the summary card and
 * the list of tools. The summary card sends to the best-practices guide;
 * each tool is one button, 48 px at least, whose text is its title then
 * its line, so a screen reader reads both, and a touch navigates to its
 * page. Nothing is read from the phone or the network.
 */
export class OptionsSecurityComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-component" class="guide security">
      <HeadingComponent title="t('security.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.intro')"/>

        <section class="guide__card security__summary" aria-labelledby="security-summary">
          <div class="guide__card-head">
            <span class="guide__tile"><OptionsIconComponent name="'security'"/></span>
            <h2 id="security-summary" t-esc="t('security.summary.title')"/>
          </div>
          <p t-esc="t('security.summary.start')"/>
          <button type="button" class="guide__action guide__go security__start"
                  t-on-click="() => this.navigate(practicesRoute)">
            <t t-esc="t('security.summary.read')"/> <span aria-hidden="true">›</span>
          </button>
        </section>

        <section class="guide__section" aria-labelledby="security-tools">
          <h2 id="security-tools" t-esc="t('security.tools.title')"/>
          <ul class="security__tools">
            <li t-foreach="tools" t-as="tool" t-key="tool.id">
              <button type="button" class="security__tool" t-att-data-tool="tool.id"
                      t-on-click="() => this.navigate(tool.url)">
                <span class="guide__tile"><OptionsIconComponent name="tool.icon"/></span>
                <span class="security__tool-text">
                  <span class="security__tool-title" t-esc="t(tool.titleKey)"/>
                  <!-- A space between the two, so a screen reader reads them as two phrases -->
                  <t t-esc="' '"/>
                  <span class="security__tool-line" t-esc="t(tool.textKey)"/>
                </span>
                <span class="security__tool-next"><OptionsIconComponent name="'next'"/></span>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </div>
  `;

    static components = { HeadingComponent, OptionsIconComponent };

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [{ label: this.t("options.title"), url: "/options" }];
    }

    get tools(): readonly SecurityTool[] {
        return SECURITY_TOOLS;
    }

    get practicesRoute(): string {
        return SECURITY_PRACTICES_ROUTE;
    }
}
