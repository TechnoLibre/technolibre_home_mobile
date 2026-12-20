import { useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { returnToOptionsAt, useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import lamejsLicense from "../../../assets/licenses/breezystack-lamejs.LICENSE.txt?raw";
import lgplText from "../../../assets/licenses/LGPL-3.0.txt?raw";
import gplText from "../../../assets/licenses/GPL-3.0.txt?raw";
import unicodeLicense from "../../../assets/licenses/unicode-cldr.LICENSE.txt?raw";
import qrcodeLicense from "../../../assets/licenses/qrcode.LICENSE.txt?raw";
import dijkstrajsLicense from "../../../assets/licenses/dijkstrajs.LICENSE.txt?raw";

/** One bundled third-party library or data set whose licence asks to be named in the app. */
export interface ThirdPartyNotice {
    /** The library's key in the reading page's address, /options/licenses/<id>: stable, unlike its display name. */
    id: string;
    name: string;
    version: string;
    license: string;
    /** The i18n key of the short line under the name on the list row. */
    purposeKey: string;
    /** The i18n key of the sentence on what the app uses it for, given {name} and {license}; `options.licenses_use` when absent. */
    useKey?: string;
    /** Where the library's source can be read. */
    sourceUrl: string;
    /** The notice from the library's authors, as the package ships it. */
    authorsNotice: string;
    /** The i18n key of a notice sentence written for the app, shown in place of authorsNotice when present. */
    authorsKey?: string;
    /** The full licence text, and the text of the licence it builds on; absent when none, and the page has no third tab. */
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
 * The paragraphs of a licence text for reading on a narrow screen: blank
 * lines split paragraphs, and inside one a hard-wrapped line joins the
 * previous with one space unless it opens a list item (« a) », « (b) »,
 * « 1. », « 17. », « - »). An item mark is one letter or one or two digits
 * followed by exactly one space, so a wrapped sentence that starts with
 * « 7.  This » or « it) with » stays in its paragraph. Lines are trimmed,
 * `\r\n` line ends are accepted, and lines holding only a Markdown code
 * fence, which a LICENSE.md wraps around its text, are dropped. The words
 * are unchanged and the shipped files stay untouched: only the line breaks
 * of the fixed-width layout go.
 */
export function paragraphsOf(text: string): string[] {
    const item = /^\s*(\(?([a-z]|\d{1,2})[.)]|[-*•]) (?=\S)/i;
    const out: string[] = [];
    for (const block of text.replace(/^```\s*$/gm, "").trim().split(/\n\s*\n/)) {
        let cur: string[] = [];
        for (const line of block.split(/\r?\n/).filter((l) => l.trim())) {
            if (cur.length && item.test(line)) {
                out.push(cur.join(" "));
                cur = [];
            }
            cur.push(line.trim());
        }
        if (cur.length) out.push(cur.join(" "));
    }
    return out;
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
        id: "lamejs",
        name: "@breezystack/lamejs",
        version: "1.2.7",
        license: "LGPL-3.0",
        purposeKey: "options.licenses_purpose_lamejs",
        sourceUrl: "https://github.com/shijinyu/lamejs",
        authorsNotice: lamejsLicense,
        licenseText: lgplText,
        baseLicenseName: "GPL-3.0",
        baseLicenseText: gplText,
        basedOn: { name: "LAME", url: "https://lame.sourceforge.net" },
    },
    {
        id: "cldr-emoji",
        name: "Unicode CLDR emoji data",
        version: "Odoo 18.0",
        license: "Unicode-DFS-2016",
        purposeKey: "options.licenses_purpose_emoji",
        useKey: "options.licenses_use_emoji",
        sourceUrl: "https://github.com/unicode-org/cldr",
        authorsNotice: "Emoji data are generated from Unicode CLDR, falling under the following licence:",
        authorsKey: "options.licenses_authors_emoji",
        licenseText: unicodeLicense,
    },
    {
        id: "qrcode",
        name: "qrcode",
        version: "1.5.4",
        license: "MIT",
        purposeKey: "options.licenses_purpose_qrcode",
        useKey: "options.licenses_use_qrcode",
        sourceUrl: "https://github.com/soldair/node-qrcode",
        authorsNotice: copyrightOf(qrcodeLicense),
        licenseText: qrcodeLicense,
    },
    {
        id: "dijkstrajs",
        name: "dijkstrajs",
        version: "1.0.3",
        license: "MIT",
        purposeKey: "options.licenses_purpose_dijkstrajs",
        useKey: "options.licenses_use_dijkstrajs",
        sourceUrl: "https://github.com/tcort/dijkstrajs",
        authorsNotice: copyrightOf(dijkstrajsLicense),
        licenseText: dijkstrajsLicense,
    },
];

/** The library listed under `id`, or undefined for an id no entry carries (a stale or typed address). */
export function noticeById(id: string): ThirdPartyNotice | undefined {
    return THIRD_PARTY_NOTICES.find((n) => n.id === id);
}

/**
 * The Options entry that lists the bundled third-party libraries, one row
 * each: name, version, licence badge and purpose line, then a ›. A row opens
 * the library's reading page (OptionsLicenseReaderComponent), which holds
 * the long texts, so the list stays short whatever their length.
 */
export class OptionsLicensesComponent extends EnhancedComponent {
    static template = xml`
    <li id="licenses" class="options-list__item options-fold" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-licenses__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('options.licenses')"/>
        <span class="options-fold__status" t-esc="notices.length"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-licenses__body" class="options-fold__body options-licenses">
        <p class="options-fold__intro" t-esc="t('options.licenses_intro')"/>
        <ul class="options-licenses__list">
          <li t-foreach="notices" t-as="notice" t-key="notice.id">
            <button type="button" class="options-licenses__row" t-on-click="() => this.openNotice(notice.id)">
              <span class="options-licenses__main">
                <span class="options-licenses__name">
                  <span t-esc="notice.name"/>
                  <span class="options-licenses__version" t-esc="notice.version"/>
                  <span class="options-licenses__badge" t-esc="notice.license"/>
                </span>
                <span class="options-licenses__purpose" t-esc="t(notice.purposeKey)"/>
              </span>
              <span class="options-licenses__go" aria-hidden="true"><OptionsIconComponent name="'next'"/></span>
            </button>
          </li>
        </ul>
      </div>
    </li>
  `;

    static components = { OptionsIconComponent };

    fold!: OptionsFold;

    setup() {
        this.state = useState({ expanded: false });
        this.fold = useOptionsFold("licenses", {
            isOpen: () => this.state.expanded,
            setOpen: (open) => { this.state.expanded = open; },
        });
        useFeatureSection("licenses", () => this.fold.open(false));
    }

    get notices(): ThirdPartyNotice[] {
        return THIRD_PARTY_NOTICES;
    }

    /**
     * Opens the reading page of library `id`. The current entry becomes
     * /options#licenses first, so Back from the page lands on Options with
     * this row open and in view.
     */
    openNotice(id: string): void {
        returnToOptionsAt("licenses");
        this.navigate("/options/licenses/" + id);
    }

    toggleExpanded(): void {
        this.fold.toggle();
    }
}
