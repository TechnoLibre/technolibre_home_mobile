import { onMounted, onPatched, onWillDestroy, useEffect, useRef, useState, xml } from "@odoo/owl";
import { Sortable } from "sortablejs";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { HeadingComponent } from "../heading/heading_component";
import { DEV_UNLOCK_ROW_ID, OptionsDevUnlockComponent } from "./dev_unlock/options_dev_unlock_component";
import { OptionsRowAsideComponent } from "./row_aside/options_row_aside_component";
import { DEVELOPER_ROW_ID, OPTIONS_ROWS, OPTIONS_SECTIONS, OptionsRow, OptionsSection } from "./optionsRegistry";
import { OptionsIconComponent } from "./optionsIcons";
import { isSearching, matchingRowIds } from "../../services/options/optionsSearch";
import {
	cycleMode,
	moveItem,
	orderedFavorites,
	placeShown,
	readFavorites,
	togglePin,
	writeFavorites,
} from "../../services/options/optionsFavorites";
import { getCurrentLocale } from "../../i18n";
import { readRecents, recordUse, shownRecents } from "../../services/options/optionsRecents";
import { isDevBuild, knownDevMode, readDevMode } from "../../services/options/devMode";

/** Ids of every registry row: what favourites and recents may hold. */
const ROW_IDS = OPTIONS_ROWS.map((r) => r.id);

/** How many recents the page shows. */
const RECENTS_SHOWN = 4;

/** Controls of the page that are not a use of a row: the list being arranged is none either. */
const NOT_A_USE =
	".options-row-aside__star, .options-arrange, .options-shortcuts__sort, .options-shortcuts__arrange, .options-search";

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
 * panel and its plugin listeners survive while rows show and hide. A row
 * component receives its registry icon through its `icon` slot, which it
 * places first in its header, and its state through its `status` prop: a
 * panel shows it in its own header, before its chevron, and its aside
 * holds the star alone. A route row ends its link with a ›.
 *
 * Above the sections, outside a search: the favourites as a grid of
 * shortcuts (or, in the order by hand, a list to arrange by drag), then
 * the recents.
 *
 * Developer mode (devMode.ts) shows the debugOnly rows, the developer row
 * first. The unlock row is the exception to the `hidden` rule: it is
 * mounted by `t-if` only once the mode is read and off, since it holds no
 * state worth keeping, and it never shows in a development build. The
 * mode known from earlier in the session is the initial state, so a return
 * to the page draws the right rows at once.
 */
export class OptionsComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-component" t-on-click.capture="onUse" t-on-keydown.capture="onUseKey">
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
      <t t-set="favorites" t-value="favoriteRows"/>
      <t t-set="recents" t-value="recentRows"/>
      <section t-if="!searching"
               id="options-favorites"
               class="options-shortcuts"
               aria-labelledby="options-favorites-title">
        <div class="options-shortcuts__header">
          <h2 id="options-favorites-title" class="options-section__title" t-esc="t('options.favorites')"/>
          <div class="options-shortcuts__tools">
            <button t-if="canArrange"
                    type="button"
                    id="options-favorites-arrange"
                    class="options-shortcuts__arrange"
                    t-att-class="{ 'options-shortcuts__arrange--on': arranging }"
                    t-on-click="onToggleArrange"
                    t-esc="arranging ? t('options.arrange_done') : t('options.arrange')"/>
            <button type="button"
                    id="options-favorites-sort"
                    class="options-shortcuts__sort"
                    aria-describedby="options-favorites-sort-hint"
                    t-on-click="onCycleSort">
              <OptionsIconComponent name="'sort'"/>
              <span t-esc="t('options.sort.label', { mode: sortModeLabel })"/>
            </button>
            <span id="options-favorites-sort-hint" hidden="" t-esc="t('options.sort.hint')"/>
          </div>
        </div>
        <t t-if="arranging">
          <ul class="options-arrange" t-ref="arrangeList" aria-describedby="options-arrange-hint">
            <li t-foreach="favorites" t-as="row" t-key="row.id"
                class="options-arrange__item"
                t-att-data-options-arrange="row.id">
              <OptionsIconComponent name="row.icon"/>
              <span class="options-arrange__title" t-esc="title(row)"/>
              <button type="button"
                      class="options-arrange__move options-arrange__move--earlier"
                      t-att-aria-label="t('options.moveEarlier', { title: title(row) })"
                      t-att-aria-disabled="row_first ? 'true' : undefined"
                      t-on-click="() => this.onMoveClick(row.id, -1, 'earlier')">↑</button>
              <button type="button"
                      class="options-arrange__move options-arrange__move--later"
                      t-att-aria-label="t('options.moveLater', { title: title(row) })"
                      t-att-aria-disabled="row_last ? 'true' : undefined"
                      t-on-click="() => this.onMoveClick(row.id, 1, 'later')">↓</button>
              <span class="options-arrange__handle" aria-hidden="true"><OptionsIconComponent name="'grip'"/></span>
            </li>
          </ul>
          <p id="options-arrange-hint" class="options-shortcuts__hint" t-esc="t('options.arrange_hint')"/>
        </t>
        <ul t-elif="favorites.length" class="options-shortcuts__list">
          <li t-foreach="favorites" t-as="row" t-key="row.id"
              class="options-shortcut options-shortcut--favorite"
              t-att-data-options-row="row.id">
            <button type="button" class="options-shortcut__button"
                    t-att-aria-label="title(row)"
                    t-on-click="() => this.revealRow(row.id)">
              <OptionsIconComponent name="row.icon"/>
              <span class="options-shortcut__title" t-esc="title(row)"/>
            </button>
          </li>
        </ul>
        <p t-else="" class="options-shortcuts__hint" t-esc="t('options.favorites_empty')"/>
      </section>
      <section t-if="!searching and recents.length"
               id="options-recents"
               class="options-shortcuts"
               aria-labelledby="options-recents-title">
        <h2 id="options-recents-title" class="options-section__title" t-esc="t('options.recents')"/>
        <ul class="options-shortcuts__list">
          <li t-foreach="recents" t-as="row" t-key="row.id"
              class="options-shortcut options-shortcut--recent"
              t-att-data-options-row="row.id">
            <button type="button" class="options-shortcut__button"
                    t-att-aria-label="title(row)"
                    t-on-click="() => this.revealRow(row.id)">
              <OptionsIconComponent name="row.icon"/>
              <span class="options-shortcut__title" t-esc="title(row)"/>
            </button>
          </li>
        </ul>
      </section>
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
                  <span class="options-list__next"><OptionsIconComponent name="'next'"/></span>
                </a>
                <OptionsRowAsideComponent row="row" title="title(row)" status="state.statuses[row.id]"
                                          pinned="state.favorites.pinned.includes(row.id)"
                                          onTogglePin.bind="onTogglePin"/>
              </li>
              <t t-else="" t-component="row.component" hidden="!visible.has(row.id)" status="state.statuses[row.id]">
                <t t-set-slot="icon">
                  <OptionsIconComponent name="row.icon"/>
                </t>
                <t t-set-slot="aside">
                  <OptionsRowAsideComponent row="row" title="title(row)" status="row.kind === 'panel' ? null : state.statuses[row.id]"
                                            pinned="state.favorites.pinned.includes(row.id)"
                                            onTogglePin.bind="onTogglePin"/>
                </t>
              </t>
            </t>
            <OptionsDevUnlockComponent t-if="section.id === 'about' and state.devModeRead and !state.isDebug" hidden="searching"/>
          </ul>
        </section>
      </t>
    </div>
  `;

	sections: SectionView[] = OPTIONS_SECTIONS.map((s) => ({
		...s,
		rows: OPTIONS_ROWS.filter((r) => r.section === s.id),
	}));

	arrangeList!: { el: HTMLElement | null };

	searchInput!: { el: HTMLInputElement | null };

	/** The favourite and the control of it that take the focus after the next render. */
	focusAfterMove: { id: string; control: string } | null = null;

	/** True from an unlock to the next render: the developer row takes the focus of the gone unlock button. */
	focusDeveloper = false;

	setup() {
		const known = knownDevMode();
		this.state = useState({
			isDebug: known ?? isDevBuild(),
			// False until the mode is known: the unlock row waits for it.
			devModeRead: known !== null,
			// The answer of each row that has an `available` reader; such a
			// row stays hidden until its answer is true.
			available: {} as Record<string, boolean>,
			query: "",
			// The favourites show as the list to arrange rather than as
			// shortcuts; only while sorted by hand. Not stored.
			arranging: false,
			statuses: {} as Record<string, string | null>,
			favorites: readFavorites(ROW_IDS),
			// Read once: the row of recents stays as it was when the page opened.
			recents: readRecents(ROW_IDS),
		});

		onMounted(() => {
			this.eventBus.addEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
			this.eventBus.addEventListener(Events.DEV_MODE_LOCKED, this._onDevModeLocked);
			this.eventBus.addEventListener(Events.OPTIONS_STATUS_CHANGED, this._onStatusChanged);
			// The row a deep link names may depend on developer mode: the
			// scroll waits for the mode as well as for the rows' availability.
			const devModeRead = readDevMode().then((on) => {
				this.state.isDebug = on;
				this.state.devModeRead = true;
			});
			Promise.all([this.resolveAvailability(), devModeRead]).then(() => this.scrollToHashRow());
			this.resolveStatuses();
			// A relative time ages and the app may come back from the background
			// changed: the states are read again each minute while shown, and on
			// the return to the foreground.
			document.addEventListener("visibilitychange", this._onVisibilityChange);
			this.statusTimer = setInterval(() => {
				if (document.visibilityState === "visible") this.resolveStatuses();
			}, STATUS_REFRESH_MS);
		});

		// SortableJS lives on the list to arrange, which exists only while
		// the favourites are arranged; a new list element replaces it.
		this.arrangeList = useRef("arrangeList");
		this.searchInput = useRef("searchInput");
		useEffect(
			(el: HTMLElement | null) => {
				if (!el) return;
				const sortable = Sortable.create(el, {
					animation: 150,
					ghostClass: "sortable-ghost",
					handle: ".options-arrange__handle",
					onEnd: (evt: any) => this.onSortEnd(evt),
				});
				return () => sortable.destroy?.();
			},
			() => [this.arrangeList.el],
		);

		// After a move by a move button, the focus returns to the same
		// button of the moved favourite. After an unlock, it goes to the
		// developer row, where the unlock row was.
		onPatched(() => {
			if (this.focusDeveloper) {
				this.focusDeveloper = false;
				document.querySelector<HTMLElement>(`#options-component #${DEVELOPER_ROW_ID} > a`)?.focus();
			}
			if (!this.focusAfterMove) return;
			const { id, control } = this.focusAfterMove;
			this.focusAfterMove = null;
			document.querySelector<HTMLElement>(`#options-favorites [data-options-arrange="${id}"] ${control}`)?.focus();
		});

		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
			this.eventBus.removeEventListener(Events.DEV_MODE_LOCKED, this._onDevModeLocked);
			this.eventBus.removeEventListener(Events.OPTIONS_STATUS_CHANGED, this._onStatusChanged);
			document.removeEventListener("visibilitychange", this._onVisibilityChange);
			if (this.statusTimer !== undefined) clearInterval(this.statusTimer);
		});
	}

	_onDevModeUnlocked = () => {
		this.state.isDebug = true;
		this.state.devModeRead = true;
		this.focusDeveloper = true;
	};

	_onDevModeLocked = () => {
		this.state.isDebug = false;
		this.state.devModeRead = true;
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

	/**
	 * Asks each row's `available` reader once; a reader that throws leaves
	 * its row hidden. Resolves once every reader has answered.
	 */
	resolveAvailability(): Promise<void> {
		const ctx = { appService: this.appService, databaseService: this.databaseService };
		const answers = OPTIONS_ROWS.filter((row) => row.available).map((row) =>
			Promise.resolve()
				.then(() => row.available!(ctx))
				.then((ok) => { this.state.available[row.id] = ok === true; })
				.catch(() => { this.state.available[row.id] = false; }),
		);
		return Promise.all(answers).then(() => undefined);
	}

	/**
	 * A deep link `/options#<id>` to a row of the page that is not a panel
	 * (a route, an action, the developer unlock row) scrolls that row into
	 * view. It runs once the rows' availability and developer mode are
	 * known, two frames later, so that a row shown by its answer is drawn. A panel row does it
	 * itself, unfolded, through useFeatureSection; an id that names no row
	 * of the page leaves it at its top. The developer row and the unlock
	 * row hold one place, one mounted at a time: a link naming either goes
	 * to the one the mode shows.
	 */
	scrollToHashRow(): void {
		if (typeof window === "undefined") return;
		let id = window.location.hash.replace(/^#/, "");
		if (id === DEVELOPER_ROW_ID || id === DEV_UNLOCK_ROW_ID) id = this.state.isDebug ? DEVELOPER_ROW_ID : DEV_UNLOCK_ROW_ID;
		if (!id || OPTIONS_ROWS.some((r) => r.id === id && r.kind === "panel")) return;
		requestAnimationFrame(() => requestAnimationFrame(() => {
			const el = document.getElementById(id);
			if (el?.tagName === "LI" && el.closest("#options-component")) {
				el.scrollIntoView({ behavior: "smooth", block: "start" });
			}
		}));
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

	/** The favourites that show, in their sort order. */
	get favoriteRows(): OptionsRow[] {
		return orderedFavorites(this.state.favorites, OPTIONS_ROWS, {
			title: (row) => this.title(row),
			isShown: (row) => this.isShown(row),
			locale: getCurrentLocale(),
		});
	}

	/** The current sort mode, as the sort button says it. */
	get sortModeLabel(): string {
		switch (this.state.favorites.mode) {
			case "alpha": return this.t("options.sort.alpha");
			case "manual": return this.t("options.sort.manual");
			default: return this.t("options.sort.pinned");
		}
	}

	/** Moves to the next sort mode and stores it; the favourites show as shortcuts again. */
	onCycleSort(): void {
		const byId = new Map(OPTIONS_ROWS.map((r) => [r.id, r]));
		this.state.favorites = cycleMode(this.state.favorites, (id) => this.title(byId.get(id)!), getCurrentLocale());
		this.state.arranging = false;
		writeFavorites(this.state.favorites);
	}

	/** True when the favourites can be arranged: sorted by hand, two of them at least. */
	get canArrange(): boolean {
		return this.state.favorites.mode === "manual" && this.favoriteRows.length >= 2;
	}

	/** True while the favourites show as the list to arrange. */
	get arranging(): boolean {
		return this.state.arranging && this.canArrange;
	}

	/** « Ranger » shows the list to arrange, « Terminé » the shortcuts again. */
	onToggleArrange(): void {
		this.state.arranging = !this.arranging;
	}

	/** Moves the shown favourite at `from` to `to`; the order by hand is stored. */
	moveFavorite(from: number, to: number): void {
		const shown = moveItem(this.favoriteRows.map((r) => r.id), from, to);
		const manual = placeShown(this.state.favorites.manual, shown);
		this.state.favorites = { ...this.state.favorites, manual };
		writeFavorites(this.state.favorites);
	}

	/**
	 * End of a drag: SortableJS has moved the node itself; it goes back to
	 * its place first, so that Owl alone redraws the list from the state.
	 */
	onSortEnd(evt: { from: HTMLElement; item: HTMLElement; oldIndex: number; newIndex: number }): void {
		const { from, item, oldIndex, newIndex } = evt;
		item.remove();
		from.insertBefore(item, from.children[oldIndex] ?? null);
		if (oldIndex !== newIndex) this.moveFavorite(oldIndex, newIndex);
	}

	/**
	 * A move button moves its favourite one step, earlier (-1) or later (1):
	 * the order by hand without dragging (WCAG 2.5.7), by a single tap, a
	 * screen reader's double tap or the keyboard. The buttons show on every
	 * row of the list to arrange, beside the handle. At either end of the
	 * list the favourite stays in place; the button that would move it out
	 * says so by aria-disabled, and keeps its focus.
	 */
	onMoveClick(id: string, step: number, side: "earlier" | "later"): void {
		this.focusAfterMove = { id, control: `.options-arrange__move--${side}` };
		this.moveFavorite(this.favoriteIndex(id), this.favoriteIndex(id) + step);
	}

	/** Position of the favourite among those shown, -1 when it does not show. */
	favoriteIndex(id: string): number {
		return this.favoriteRows.findIndex((r) => r.id === id);
	}

	/** The recents shown: the first four of the page's opening that are not favourites and show. */
	get recentRows(): OptionsRow[] {
		const byId = new Map(OPTIONS_ROWS.map((r) => [r.id, r]));
		return shownRecents(this.state.recents, this.state.favorites.pinned, (id) => this.isShown(byId.get(id)!), RECENTS_SHOWN)
			.map((id) => byId.get(id)!);
	}

	/**
	 * Records a use of the row a touch lands on: a shortcut (its
	 * `data-options-row`) or a row of a section (its `<li id>`). It listens
	 * in the capture phase, since row links stop the event's propagation.
	 * The star, the list to arrange, the sort and arrange buttons and the
	 * search field are no use.
	 */
	onUse(ev: Event): void {
		const target = ev.target as HTMLElement | null;
		if (!target?.closest || target.closest(NOT_A_USE)) return;
		const shortcut = target.closest<HTMLElement>("[data-options-row]");
		const row = shortcut ?? target.closest<HTMLElement>(".options-section .options-list > li[id]");
		const id = shortcut ? shortcut.dataset.optionsRow : row?.id;
		if (id) recordUse(id, ROW_IDS);
	}

	/**
	 * Enter and Space on a header `role="button"` count as a touch: such a
	 * header opens on the key without a click event. A native button, and a
	 * link on Enter, fire a click that onUse counts already; a key typed in
	 * a field of an unfolded panel, or Space on a link, is no use.
	 */
	onUseKey(ev: KeyboardEvent): void {
		if (ev.key !== "Enter" && ev.key !== " ") return;
		const target = ev.target as HTMLElement | null;
		if (!target?.matches?.('[role="button"]') || target.matches("a, button")) return;
		this.onUse(ev);
	}

	/** Pins the row, or unpins it, and stores the favourites. */
	onTogglePin(id: string): void {
		this.state.favorites = togglePin(this.state.favorites, id);
		writeFavorites(this.state.favorites);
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

	/**
	 * Does what touching the row does, for a shortcut that is not the row:
	 * a route navigates, an action touches the row's control marked
	 * `data-options-primary` (same dialog, same confirmation), a panel is
	 * unfolded by Events.OPTIONS_REVEAL. The row component is never
	 * mounted twice.
	 */
	revealRow(id: string): void {
		const row = OPTIONS_ROWS.find((r) => r.id === id);
		if (!row) return;
		if (row.kind === "route") {
			this.navigate(row.url!);
		} else if (row.kind === "action") {
			document.getElementById(row.id)?.querySelector<HTMLElement>("[data-options-primary]")?.click();
		} else {
			this.eventBus.trigger(Events.OPTIONS_REVEAL, { id: row.id });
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
