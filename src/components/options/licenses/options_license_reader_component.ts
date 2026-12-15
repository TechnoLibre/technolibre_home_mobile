import { useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { copyText } from "../reader/readerText";
import { noticeById, paragraphsOf, type ThirdPartyNotice } from "./options_licenses_component";

/** The texts a library's page can show, one tab each. */
export type LicenseTab = "license" | "authors" | "base";

/**
 * The reflowed paragraphs of each text already shown, keyed by the text: a
 * render of the base tab reads the GPL (674 lines) again, the reflow runs
 * once per text for the life of the app.
 */
const PARAGRAPHS = new Map<string, string[]>();

/**
 * The reading page of one bundled library, /options/licenses/:id: a card
 * with its name, version, licence badge, what the app uses it for and its
 * source link, then its long texts behind tabs (the licence, the authors'
 * notice when not blank, the licence it builds on when any), shown one at a
 * time in reflowed monospace paragraphs. « Copier le texte » copies the raw
 * text of the open tab; « Agrandir le texte » toggles a larger size; a
 * status line says what the copy did. An id no library carries shows a
 * line saying so and a button back to the licences row.
 */
export class OptionsLicenseReaderComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-license-reader-component" class="license-reader">
      <HeadingComponent title="notice ? notice.name : t('options.licenses')" breadcrumbs="breadcrumbs"/>
      <div class="license-reader__body">
        <t t-if="notice">
          <section class="license-reader__card">
            <p class="license-reader__name">
              <span t-esc="notice.name"/>
              <span class="license-reader__muted" t-esc="notice.version"/>
              <span class="license-reader__badge" t-esc="notice.license"/>
            </p>
            <p class="license-reader__muted" t-esc="t(notice.purposeKey)"/>
            <p t-esc="t(notice.useKey or 'options.licenses_use', {name: notice.name, license: notice.license})"/>
            <p><a t-att-href="notice.sourceUrl" target="_blank" rel="noreferrer noopener"
                  t-att-aria-label="t('options.licenses_source') + ' ' + notice.sourceUrl"><t t-esc="t('options.licenses_source_link')"/> <span aria-hidden="true">↗</span></a></p>
            <p t-if="notice.basedOn">
              <t t-esc="t('options.licenses_based_on', {name: notice.basedOn.name})"/>
              <t t-esc="' '"/>
              <a t-att-href="notice.basedOn.url" target="_blank" rel="noreferrer noopener" t-esc="notice.basedOn.url"/>
            </p>
          </section>

          <div class="license-reader__tabs" role="tablist" t-att-aria-label="notice.name">
            <button t-foreach="tabs()" t-as="tab" t-key="tab.key" type="button" role="tab"
                    class="license-reader__tab" t-att-id="'license-reader__tab-' + tab.key"
                    t-att-aria-selected="state.tab === tab.key ? 'true' : 'false'" aria-controls="license-reader__panel"
                    t-on-click="() => this.selectTab(tab.key)" t-esc="tab.label"/>
          </div>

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
        <t t-else="">
          <p class="license-reader__missing" t-esc="t('options.licenses_missing')"/>
          <button type="button" class="license-reader__action" t-on-click="() => this.goBack()" t-esc="t('options.licenses_back')"/>
        </t>
      </div>
    </div>
  `;

	static components = { HeadingComponent };

	/** The library the address names; undefined for an unknown id. */
	notice: ThirdPartyNotice | undefined;

	setup(): void {
		this.state = useState({ tab: "license" as LicenseTab, large: false, status: "" });
		const id = this.router.getRouteParams(window.location.pathname).get("id") ?? "";
		this.notice = noticeById(id);
	}

	get breadcrumbs(): Array<{ label: string; url: string }> {
		return [
			{ label: this.t("options.title"), url: "/options" },
			{ label: this.t("options.licenses"), url: "/options#licenses" },
		];
	}

	/** The tabs of the page: Licence always, Auteurs when the authors' notice is not blank, the base licence when the entry has one. */
	tabs(): Array<{ key: LicenseTab; label: string }> {
		const notice = this.notice;
		if (!notice) return [];
		const out: Array<{ key: LicenseTab; label: string }> = [
			{ key: "license", label: this.t("options.licenses_tab_license") },
		];
		if (notice.authorsNotice.trim() !== "") out.push({ key: "authors", label: this.t("options.licenses_tab_authors") });
		if (notice.baseLicenseText) {
			out.push({ key: "base", label: this.t("options.licenses_base_text", { name: notice.baseLicenseName ?? "" }) });
		}
		return out;
	}

	/** The raw text of the open tab, as shipped: the authors' tab gives the app's translated sentence when the entry has one. */
	text(): string {
		const notice = this.notice;
		if (!notice) return "";
		switch (this.state.tab as LicenseTab) {
			case "authors":
				return notice.authorsKey ? this.t(notice.authorsKey) : notice.authorsNotice;
			case "base":
				return notice.baseLicenseText ?? "";
			default:
				return notice.licenseText;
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
	selectTab(key: LicenseTab): void {
		this.state.tab = key;
		this.state.status = "";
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
