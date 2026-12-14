import { useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import lamejsLicense from "../../../assets/licenses/breezystack-lamejs.LICENSE.txt?raw";
import lgplText from "../../../assets/licenses/LGPL-3.0.txt?raw";
import gplText from "../../../assets/licenses/GPL-3.0.txt?raw";
import unicodeLicense from "../../../assets/licenses/unicode-cldr.LICENSE.txt?raw";
import qrcodeLicense from "../../../assets/licenses/qrcode.LICENSE.txt?raw";
import dijkstrajsLicense from "../../../assets/licenses/dijkstrajs.LICENSE.txt?raw";

/** One bundled third-party library or data set whose licence asks to be named in the app. */
export interface ThirdPartyNotice {
    name: string;
    version: string;
    license: string;
    /** The i18n key of the sentence on what the app uses it for, given {name} and {license}; `options.licenses_use` when absent. */
    useKey?: string;
    /** Where the library's source can be read. */
    sourceUrl: string;
    /** The notice from the library's authors, as the package ships it. */
    authorsNotice: string;
    /** The i18n key of a notice sentence written for the app, shown in place of authorsNotice when present. */
    authorsKey?: string;
    /** The full licence text, and the text of the licence it builds on; absent when none, and no button shows it. */
    licenseText: string;
    baseLicenseName?: string;
    baseLicenseText?: string;
    /** The work the library derives from, whose authors ask to be acknowledged with a link; absent when none. */
    basedOn?: { name: string; url: string };
}

/**
 * The copyright notice of a licence text: from its first line starting with
 * « Copyright » up to the next blank line, so a notice that names its authors
 * on the lines below stays whole. Empty when the text has none.
 */
export function copyrightOf(text: string): string {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((line) => /^\s*Copyright\b/i.test(line));
    if (start < 0) return "";
    const end = lines.findIndex((line, i) => i > start && line.trim() === "");
    return lines.slice(start, end < 0 ? undefined : end).join("\n").trim();
}

/**
 * The libraries the app bundles under a licence that requires a notice. The
 * MP3 encoder of the chat voice messages is LGPL-3.0 and is linked as a
 * separate module of the bundle, which the licence allows when the app names
 * it and links to its source. The emoji names, keywords and shortcodes are
 * Unicode CLDR data under the Unicode licence, which asks for its notice to
 * be kept, converted from a file of Odoo 18's LGPL-3.0 `web` module. The QR
 * code generator `qrcode` and the `dijkstrajs` it imports are MIT, which asks
 * for the copyright and permission notice in every copy; of qrcode's
 * dependencies only dijkstrajs reaches the browser bundle, `pngjs` and
 * `yargs` serve its Node entry and command line.
 */
export const THIRD_PARTY_NOTICES: ThirdPartyNotice[] = [
    {
        name: "@breezystack/lamejs",
        version: "1.2.7",
        license: "LGPL-3.0",
        sourceUrl: "https://github.com/shijinyu/lamejs",
        authorsNotice: lamejsLicense,
        licenseText: lgplText,
        baseLicenseName: "GPL-3.0",
        baseLicenseText: gplText,
        basedOn: { name: "LAME", url: "https://lame.sourceforge.net" },
    },
    {
        name: "Unicode CLDR emoji data",
        version: "Odoo 18.0",
        license: "Unicode-DFS-2016",
        useKey: "options.licenses_use_emoji",
        sourceUrl: "https://github.com/unicode-org/cldr",
        authorsNotice: "Emoji data are generated from Unicode CLDR, falling under the following licence:",
        authorsKey: "options.licenses_authors_emoji",
        licenseText: unicodeLicense,
    },
    {
        name: "qrcode",
        version: "1.5.4",
        license: "MIT",
        useKey: "options.licenses_use_qrcode",
        sourceUrl: "https://github.com/soldair/node-qrcode",
        authorsNotice: copyrightOf(qrcodeLicense),
        licenseText: qrcodeLicense,
    },
    {
        name: "dijkstrajs",
        version: "1.0.3",
        license: "MIT",
        useKey: "options.licenses_use_dijkstrajs",
        sourceUrl: "https://github.com/tcort/dijkstrajs",
        authorsNotice: copyrightOf(dijkstrajsLicense),
        licenseText: dijkstrajsLicense,
    },
];

/** The Options entry that lists the bundled third-party libraries with their licence. */
export class OptionsLicensesComponent extends EnhancedComponent {
    static template = xml`
    <li id="licenses" class="options-list__item options-sync" t-att-hidden="props.hidden">
      <div
        class="options-sync__header"
        role="button"
        tabindex="0"
        t-att-aria-expanded="state.expanded ? 'true' : 'false'"
        aria-controls="options-licenses__body"
        t-on-click="toggleExpanded"
        t-on-keydown="(ev) => (ev.key === 'Enter' || ev.key === ' ') ? toggleExpanded() : null"
      >
        <t t-slot="icon"/>
        <span t-esc="t('options.licenses')"/>
        <span aria-hidden="true" t-esc="state.expanded ? '▲' : '▼'" />
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-licenses__body" class="options-sync__body">
        <p class="options-sync__info" t-esc="t('options.licenses_intro')"/>
        <t t-foreach="notices" t-as="notice" t-key="notice.name">
          <h4 t-esc="notice.name + ' ' + notice.version + ' — ' + notice.license"/>
          <p class="options-sync__info" t-esc="t(notice.useKey or 'options.licenses_use', {name: notice.name, license: notice.license})"/>
          <p class="options-sync__info">
            <a t-att-href="notice.sourceUrl" target="_blank" rel="noreferrer noopener"
               t-esc="t('options.licenses_source') + ' ' + notice.sourceUrl"/>
          </p>
          <p t-if="notice.basedOn" class="options-sync__info">
            <t t-esc="t('options.licenses_based_on', {name: notice.basedOn.name})"/>
            <a t-att-href="notice.basedOn.url" target="_blank" rel="noreferrer noopener" t-esc="notice.basedOn.url"/>
          </p>
          <h5 t-esc="t('options.licenses_authors')"/>
          <pre class="options-licenses__text" t-esc="notice.authorsKey and t(notice.authorsKey) or notice.authorsNotice"/>
          <h5 t-esc="notice.license"/>
          <pre class="options-licenses__text" t-esc="notice.licenseText"/>
          <button t-if="notice.baseLicenseName" class="chat-new__chip" t-att-aria-expanded="state.base ? 'true' : 'false'"
                  t-on-click="toggleBase" t-esc="t('options.licenses_base', {name: notice.baseLicenseName})"/>
          <pre t-if="notice.baseLicenseText and state.base" class="options-licenses__text" t-esc="notice.baseLicenseText"/>
        </t>
      </div>
    </li>
  `;

    setup() {
        this.state = useState({ expanded: false, base: false });
        useFeatureSection("licenses", () => { this.state.expanded = true; });
    }

    get notices(): ThirdPartyNotice[] {
        return THIRD_PARTY_NOTICES;
    }

    toggleBase(): void {
        this.state.base = !this.state.base;
    }

    toggleExpanded(): void {
        this.state.expanded = !this.state.expanded;
    }
}
