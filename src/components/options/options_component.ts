import { onMounted, onWillDestroy, useRef, useState, xml } from "@odoo/owl";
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
import { isSearching, matchingRowIds } from "../../services/options/optionsSearch";

/** How often the shown states are read again: a relative time moves by the minute. */
const STATUS_REFRESH_MS = 60_000;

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
      <div class="options-search">
        <OptionsIconComponent name="'search'"/>
        <input type="search"
               id="options-search"
               class="options-search__input"
               t-ref="searchInput"
               t-att-aria-label="t('options.search.label')"
               t-att-placeholder="t('options.search.placeholder')"
               t-att-value="state.query"
               t-on-input="onSearchInput"/>
        <button t-if="state.query"
                type="button"
                class="options-search__clear"
                t-att-aria-label="t('options.search.clear')"
                t-on-click="onClearSearch">
          <OptionsIconComponent name="'clear'"/>
        </button>
      </div>
      <p role="status" class="options-search__empty"><t t-if="noMatch" t-esc="t('options.search.empty', { query: state.query.trim() })"/></p>
      <t t-set="visible" t-value="visibleIds"/>
      <t t-foreach="sections" t-as="section" t-key="section.id">
        <section class="options-section"
                 t-att-hidden="!section.rows.some((r) => visible.has(r.id))"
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
                  t-att-hidden="!visible.has(row.id)">
                <a href="#" role="button" t-att-aria-label="title(row)"
                   t-on-click.stop.prevent="() => this.onRouteClick(row)">
                  <OptionsIconComponent name="row.icon"/>
                  <span t-esc="title(row)"/>
                </a>
                <OptionsRowAsideComponent row="row" status="state.statuses[row.id]"/>
              </li>
              <t t-else="" t-component="row.component" hidden="!visible.has(row.id)">
                <t t-set-slot="icon">
                  <OptionsIconComponent name="row.icon"/>
                </t>
                <t t-set-slot="aside">
                  <OptionsRowAsideComponent row="row" status="state.statuses[row.id]"/>
                </t>
              </t>
            </t>
            <OptionsDevUnlockComponent t-if="section.id === 'about'" hidden="searching"/>
          </ul>
        </section>
      </t>
    </div>
  `;

	sections: SectionView[] = OPTIONS_SECTIONS.map((s) => ({
		...s,
		rows: OPTIONS_ROWS.filter((r) => r.section === s.id),
	}));

	searchInput!: { el: HTMLInputElement | null };

	setup() {
		// `available` holds the answer of each row that has an `available`
		// reader; such a row stays hidden until its answer is true.
		this.state = useState({ isDebug: IS_DEBUG_BUILD, available: {} as Record<string, boolean>, query: "",
			statuses: {} as Record<string, string | null> });
		this.searchInput = useRef("searchInput");

		onMounted(async () => {
			this.eventBus.addEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
			this.eventBus.addEventListener(Events.OPTIONS_STATUS_CHANGED, this._onStatusChanged);
			this.resolveAvailability();
			this.resolveStatuses();
			// A relative time ages and the app may come back from the background
			// changed: the states are read again each minute while shown, and on
			// the return to the foreground.
			document.addEventListener("visibilitychange", this._onVisibilityChange);
			this.statusTimer = setInterval(() => {
				if (document.visibilityState === "visible") this.resolveStatuses();
			}, STATUS_REFRESH_MS);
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
			this.eventBus.removeEventListener(Events.OPTIONS_STATUS_CHANGED, this._onStatusChanged);
			document.removeEventListener("visibilitychange", this._onVisibilityChange);
			if (this.statusTimer !== undefined) clearInterval(this.statusTimer);
		});
	}

	_onDevModeUnlocked = () => {
		this.state.isDebug = true;
	};

	_onStatusChanged = () => {
		this.resolveStatuses();
	};

	_onVisibilityChange = () => {
		if (document.visibilityState === "visible") this.resolveStatuses();
	};

	/** The timer that reads the states again each minute, while the page is mounted. */
	statusTimer: ReturnType<typeof setInterval> | undefined;

	/**
	 * Reads every row's state, all at once; the page is already drawn and
	 * each state appears as its reader answers. A reader that throws gives
	 * the row no state.
	 */
	resolveStatuses(): void {
		const ctx = { appService: this.appService, databaseService: this.databaseService };
		for (const row of OPTIONS_ROWS) {
			if (!row.status) continue;
			Promise.resolve()
				.then(() => row.status!(ctx))
				.then((value) => { this.state.statuses[row.id] = value ?? null; })
				.catch(() => { this.state.statuses[row.id] = null; });
		}
	}

	/** Asks each row's `available` reader once; a reader that throws leaves its row hidden. */
	resolveAvailability(): void {
		const ctx = { appService: this.appService, databaseService: this.databaseService };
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

	/** True while the search field holds a non-blank query. */
	get searching(): boolean {
		return isSearching(this.state.query);
	}

	/** Ids of the rows to show: every shown row, or those matching the query. */
	get visibleIds(): Set<string> {
		return new Set(matchingRowIds(OPTIONS_ROWS, this.state.query, {
			title: (row) => this.title(row),
			keywords: (row) => this.t(row.keywordsKey),
			isShown: (row) => this.isShown(row),
		}));
	}

	/** True when a search leaves no row to show. */
	get noMatch(): boolean {
		return this.searching && this.visibleIds.size === 0;
	}

	onSearchInput(ev: Event): void {
		this.state.query = (ev.target as HTMLInputElement).value;
	}

	/** Empties the search and gives the focus back to its field, the clear button being gone. */
	onClearSearch(): void {
		this.state.query = "";
		if (this.searchInput.el) {
			this.searchInput.el.value = "";
			this.searchInput.el.focus();
		}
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
