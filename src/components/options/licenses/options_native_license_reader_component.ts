import { useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import { copyText } from "../reader/readerText";
import {
    LICENCE_FAMILY_TEXTS,
    type NativeLicenceGroup,
    type NativeNotice,
} from "../../../services/licences/nativeLicences";
import {
    nativeCountLabel,
    nativeGroupBySlug,
    nativeGroupLabel,
    nativeGroupSlug,
    paragraphsOf,
} from "./options_licenses_component";

/** The tabs a native page can show: the group's libraries, a library's own licence, the licence family text. */
export type NativeLicenseTab = "libraries" | "own" | "license";

/**
 * The reflowed paragraphs of each text already shown, keyed by the text: the
 * Apache-2.0 text is shared by a group and its libraries' pages, the reflow
 * runs once per text for the life of the app.
 */
const PARAGRAPHS = new Map<string, string[]>();

/**
 * The reading pages of the Android native libraries, styled by the
 * license-reader classes of OptionsLicenseReaderComponent.
 *
 * /options/licenses/native/:slug is a licence group: a card with the
 * licence, the number of libraries and what they are, then tabs. The
 * libraries tab lists each library's name and version, a link to its
 * source when the package names one, and when the library ships its own
 * LICENSE a button to the library's page. The licence tab, present when
 * the licence has a family text, shows it.
 *
 * /options/licenses/native/:slug/:lib is one library of the group, `lib`
 * its name: a card with name, version, licence and source link, then its
 * own LICENSE and the family text, one tab each, as present.
 *
 * A text tab has « Copier le texte », which copies the raw text, and
 * « Agrandir le texte », as on the web libraries' page; a status line says
 * what the copy did. An unknown group or library shows a line saying so and
 * a button back to the licences row of Options.
 */
export class OptionsNativeLicenseReaderComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-native-license-reader-component" class="license-reader">
      <HeadingComponent title="title" breadcrumbs="breadcrumbs"/>
      <div class="license-reader__body">
        <t t-if="found">
          <section class="license-reader__card">
            <t t-if="library">
              <p class="license-reader__name">
                <span t-esc="library.name"/>
                <span class="license-reader__muted" t-esc="library.version"/>
                <span class="license-reader__badge" t-esc="label"/>
              </p>
              <p t-if="library.url"><a t-att-href="library.url" target="_blank" rel="noreferrer noopener"
                    t-att-aria-label="t('options.licenses_source') + ' ' + library.url"><t t-esc="t('options.licenses_source_link')"/> <span aria-hidden="true">↗</span></a></p>
            </t>
            <t t-else="">
              <p class="license-reader__name" t-esc="label"/>
              <p class="license-reader__muted" t-esc="countLabel"/>
              <p t-esc="useSentence"/>
            </t>
          </section>

          <div class="license-reader__tabs" role="tablist" t-att-aria-label="title">
            <button t-foreach="tabs()" t-as="tab" t-key="tab.key" type="button" role="tab"
                    class="license-reader__tab" t-att-id="'license-reader__tab-' + tab.key"
                    t-att-aria-selected="state.tab === tab.key ? 'true' : 'false'" aria-controls="license-reader__panel"
                    t-on-click="() => this.selectTab(tab.key)" t-esc="tab.label"/>
          </div>

          <div t-if="state.tab === 'libraries'" id="license-reader__panel" role="tabpanel"
               aria-labelledby="license-reader__tab-libraries">
            <ul class="native-licenses__list">
              <li t-foreach="group.notices" t-as="lib" t-key="lib.name" class="native-licenses__item">
                <p class="native-licenses__name" t-att-id="'native-licenses__name-' + lib_index">
                  <span t-esc="lib.name"/>
                  <span class="license-reader__muted" t-esc="lib.version"/>
                </p>
                <p t-if="lib.url"><a t-att-href="lib.url" target="_blank" rel="noreferrer noopener"
                      t-att-aria-label="t('options.licenses_source') + ' ' + lib.url"><t t-esc="t('options.licenses_source_link')"/> <span aria-hidden="true">↗</span></a></p>
                <button t-if="lib.text" type="button" class="native-licenses__open"
                        t-att-aria-describedby="'native-licenses__name-' + lib_index"
                        t-on-click="() => this.openLibrary(lib.name)">
                  <span t-esc="t('options.licenses_native_own')"/>
                  <span class="native-licenses__go" aria-hidden="true"><OptionsIconComponent name="'next'"/></span>
                </button>
              </li>
            </ul>
          </div>
          <t t-elif="text()">
            <div class="license-reader__actions">
              <button type="button" class="license-reader__action" t-on-click="() => this.onCopy()" t-esc="t('options.licenses_copy')"/>
              <button type="button" class="license-reader__action" t-att-aria-pressed="state.large ? 'true' : 'false'"
                      t-on-click="() => this.toggleLarge()" t-esc="t('options.licenses_larger')"/>
            </div>
            <p class="license-reader__status" role="status" t-esc="state.status"/>

            <div id="license-reader__panel" role="tabpanel" t-att-aria-labelledby="'license-reader__tab-' + state.tab"
                 class="license-reader__text" t-att-class="{ 'license-reader__text--large': state.large }">
              <p t-foreach="paragraphs(text())" t-as="para" t-key="para_index" t-esc="para"/>
            </div>
          </t>
        </t>
        <t t-else="">
          <p class="license-reader__missing" t-esc="t(group ? 'options.licenses_missing' : 'options.licenses_native_missing')"/>
          <button type="button" class="license-reader__action" t-on-click="() => this.goBack()" t-esc="t('options.licenses_back')"/>
        </t>
      </div>
    </div>
  `;

    static components = { HeadingComponent, OptionsIconComponent };

    /** The group the address names; undefined for an unknown slug. */
    group: NativeLicenceGroup | undefined;

    /** The library the address names inside the group; undefined on a group's page or for an unknown name. */
    library: NativeNotice | undefined;

    /** True on a library's page, whose address carries a name after the slug. */
    onLibraryPage = false;

    setup(): void {
        const params = this.router.getRouteParams(window.location.pathname);
        this.group = nativeGroupBySlug(params.get("slug") ?? "");
        const lib = params.get("lib");
        this.onLibraryPage = lib !== undefined;
        this.library = lib === undefined ? undefined : this.group?.notices.find((n) => n.name === lib);
        const first: NativeLicenseTab = !this.onLibraryPage ? "libraries" : this.library?.text ? "own" : "license";
        this.state = useState({ tab: first, large: false, status: "" });
    }

    /** True when the address names a known group, and a known library of it on a library's page. */
    get found(): boolean {
        return !!this.group && (!this.onLibraryPage || !!this.library);
    }

    /** The group's licence as nativeGroupLabel names it; "" for an unknown group. */
    get label(): string {
        return this.group ? nativeGroupLabel(this.group.license, this.t) : "";
    }

    get countLabel(): string {
        return this.group ? nativeCountLabel(this.group.notices.length, this.t) : "";
    }

    /** What the group's libraries are: under a licence, under Google's terms, or with no declared licence. */
    get useSentence(): string {
        const license = this.group?.license ?? "";
        if (license === "LicenseRef-Google-Terms") return this.t("options.licenses_native_use_google");
        if (license === "LicenseRef-Undeclared") return this.t("options.licenses_native_use_undeclared");
        return this.t("options.licenses_native_use", { license });
    }

    get title(): string {
        if (!this.found) return this.t("options.licenses");
        return this.library ? this.library.name : this.label;
    }

    /** Options › Licences tierces, then the group on a library's page. */
    get breadcrumbs(): Array<{ label: string; url: string }> {
        const crumbs = [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("options.licenses"), url: "/options#licenses" },
        ];
        if (this.library && this.group) {
            crumbs.push({ label: this.label, url: "/options/licenses/native/" + nativeGroupSlug(this.group.license) });
        }
        return crumbs;
    }

    /** The licence family text of the group, "" when it has none (Google's terms, an undeclared licence). */
    familyText(): string {
        return this.group ? LICENCE_FAMILY_TEXTS[this.group.license] ?? "" : "";
    }

    /**
     * The tabs of the page. A group's: Bibliothèques, then the licence text
     * when there is one. A library's: its own licence when it ships one,
     * then the licence text when there is one.
     */
    tabs(): Array<{ key: NativeLicenseTab; label: string }> {
        if (!this.found || !this.group) return [];
        const out: Array<{ key: NativeLicenseTab; label: string }> = [];
        if (!this.library) out.push({ key: "libraries", label: this.t("options.licenses_native_tab_libraries") });
        else if (this.library.text) out.push({ key: "own", label: this.t("options.licenses_native_own") });
        if (this.familyText()) out.push({ key: "license", label: this.t("options.licenses_text", { license: this.label }) });
        return out;
    }

    /** The raw text of the open text tab, as shipped; "" on the libraries tab. */
    text(): string {
        switch (this.state.tab as NativeLicenseTab) {
            case "own":
                return this.library?.text ?? "";
            case "license":
                return this.familyText();
            default:
                return "";
        }
    }

    /** The paragraphs of a text as `paragraphsOf` gives them, computed once per text and then returned as the same array. */
    paragraphs(text: string): string[] {
        let paras = PARAGRAPHS.get(text);
        if (!paras) {
            paras = paragraphsOf(text);
            PARAGRAPHS.set(text, paras);
        }
        return paras;
    }

    /** Shows tab `key`; the status line of a copy made from another tab goes. */
    selectTab(key: NativeLicenseTab): void {
        this.state.tab = key;
        this.state.status = "";
    }

    /** Opens the page of library `name` of this group; Back returns to the group's page. */
    openLibrary(name: string): void {
        if (!this.group) return;
        this.navigate("/options/licenses/native/" + nativeGroupSlug(this.group.license) + "/" + encodeURIComponent(name));
    }

    /** Copies the open tab's raw text and says on the status line whether the clipboard took it. */
    async onCopy(): Promise<void> {
        const result = await copyText(this.text());
        this.state.status = result === "copied" ? this.t("options.licenses_copied") : this.t("options.licenses_copy_failed");
    }

    toggleLarge(): void {
        this.state.large = !this.state.large;
    }

    /** Back to the Options page, the licences row open and in view (useFeatureSection reads the hash). */
    goBack(): void {
        this.navigate("/options#licenses");
    }
}
