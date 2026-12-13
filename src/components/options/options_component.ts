import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";

// @ts-ignore
const IS_DEBUG_BUILD = import.meta.env.VITE_DEBUG_DEV === "true";

import { HeadingComponent } from "../heading/heading_component";
import { OptionsDevUnlockComponent } from "./dev_unlock/options_dev_unlock_component";
import { OptionsRowAsideComponent } from "./row_aside/options_row_aside_component";
import { OPTIONS_ROWS, OPTIONS_SECTIONS, OptionsRow, OptionsSection } from "./optionsRegistry";
import { OptionsIconComponent } from "./optionsIcons";

/** A section with the rows the registry places in it, in display order. */
interface SectionView extends OptionsSection {
	rows: OptionsRow[];
}

/**
 * The Options page: one `<section>` per registry section, its title, then a
 * list of its rows. A route row is written here; an action or panel row is
 * its own component, which renders its `<li id>` and receives the row's
 * aside through its `aside` slot.
 *
 * A row is hidden through the `hidden` attribute (the `hidden` prop of a row
 * component), never by `t-if`: a component stays mounted, so an unfolded
 * panel and its plugin listeners survive while rows show and hide.
 */
export class OptionsComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-component">
      <HeadingComponent title="t('options.title')" />
      <t t-foreach="sections" t-as="section" t-key="section.id">
        <section class="options-section"
                 t-att-id="'options-section-' + section.id"
                 t-att-aria-labelledby="'options-section-title-' + section.id">
          <h2 class="options-section__title"
              t-att-id="'options-section-title-' + section.id"
              t-esc="t(section.titleKey)"/>
          <ul class="options-list">
            <t t-foreach="section.rows" t-as="row" t-key="row.id">
              <li t-if="row.kind === 'route'"
                  t-att-id="row.id"
                  class="options-list__item"
                  t-att-hidden="!isShown(row)">
                <a href="#" role="button" t-att-aria-label="title(row)"
                   t-on-click.stop.prevent="() => this.onRouteClick(row)">
                  <OptionsIconComponent name="row.icon"/>
                  <span t-esc="title(row)"/>
                </a>
                <OptionsRowAsideComponent row="row"/>
              </li>
              <t t-else="" t-component="row.component" hidden="!isShown(row)">
                <t t-set-slot="icon">
                  <OptionsIconComponent name="row.icon"/>
                </t>
                <t t-set-slot="aside">
                  <OptionsRowAsideComponent row="row"/>
                </t>
              </t>
            </t>
            <OptionsDevUnlockComponent t-if="section.id === 'about'"/>
          </ul>
        </section>
      </t>
    </div>
  `;

	sections: SectionView[] = OPTIONS_SECTIONS.map((s) => ({
		...s,
		rows: OPTIONS_ROWS.filter((r) => r.section === s.id),
	}));

	setup() {
		// `available` holds the answer of each row that has an `available`
		// reader; such a row stays hidden until its answer is true.
		this.state = useState({ isDebug: IS_DEBUG_BUILD, available: {} as Record<string, boolean> });

		onMounted(async () => {
			this.eventBus.addEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
			this.resolveAvailability();
			if (!IS_DEBUG_BUILD) {
				try {
					const stored = await SecureStoragePlugin.get({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
					if (stored.value === "true") this.state.isDebug = true;
				} catch {
					// not unlocked yet
				}
			}
		});

		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
		});
	}

	_onDevModeUnlocked = () => {
		this.state.isDebug = true;
	};

	/** Asks each row's `available` reader once; a reader that throws leaves its row hidden. */
	resolveAvailability(): void {
		const ctx = { appService: this.appService };
		for (const row of OPTIONS_ROWS) {
			if (!row.available) continue;
			Promise.resolve()
				.then(() => row.available!(ctx))
				.then((ok) => { this.state.available[row.id] = ok === true; })
				.catch(() => { this.state.available[row.id] = false; });
		}
	}

	/** The row's title in the current language. */
	title(row: OptionsRow): string {
		return this.t(row.titleKey);
	}

	/** Whether the row applies here: developer rows in developer mode, rows with `available` once it says yes. */
	isShown(row: OptionsRow): boolean {
		if (row.debugOnly && !this.state.isDebug) return false;
		if (row.available && this.state.available[row.id] !== true) return false;
		return true;
	}

	onRouteClick(row: OptionsRow): void {
		this.navigate(row.url!);
	}

	static components = {
		HeadingComponent,
		OptionsDevUnlockComponent,
		OptionsIconComponent,
		OptionsRowAsideComponent,
	};
}
