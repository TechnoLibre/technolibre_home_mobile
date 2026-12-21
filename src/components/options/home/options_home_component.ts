import { onPatched, useEffect, useRef, useState, xml } from "@odoo/owl";
import { Sortable } from "sortablejs";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import { homeShortcutName } from "../../home/home_shortcuts";
import {
	defaultHomePrefs,
	HOME_ICON_SIZES,
	HOME_LAYOUTS,
	HOME_SECTION_IDS,
	HOME_SHORTCUT_ICONS,
	homePrefs,
	moveShortcut,
	QUICK_NOTE_COUNTS,
	saveHomePrefs,
	setShortcutVisible,
	type HomeIconSize,
	type HomeLayout,
	type HomePrefs,
	type HomeSectionId,
	type HomeShortcutId,
} from "../../../models/homePrefs";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/** The translation key of each section's switch. */
const SECTION_KEYS: Record<HomeSectionId, string> = {
	stats: "home_custom.section.stats",
	quickNotes: "home_custom.section.quick_notes",
	tags: "home_custom.section.tags",
	startup: "home_custom.section.startup",
};

/** True when motion is to be avoided: the system's setting or the app's (Options › Apparence). */
function reducedMotion(): boolean {
	return document.documentElement.dataset.reduceMotion === "true"
		|| (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Options › Affichage › Personnaliser l'accueil: which shortcuts the home
 * page shows and in what order, its sections, the number of quick-access
 * notes, the layout of the shortcuts and the size of their icons.
 *
 * Every change is in force at once (homePrefs) and stored; a failed write
 * is logged, the change staying in force until the app closes. A shortcut
 * moves by its Monter and Descendre buttons, which keep the focus, or by
 * dragging its handle (SortableJS); either move is announced in a polite
 * live region, as are the shortcut shown or hidden and the reset.
 */
export class OptionsHomeComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-home-component" class="home-custom">
      <HeadingComponent title="t('home_custom.title')" breadcrumbs="breadcrumbs"/>
      <div class="home-custom__body">
        <p class="home-custom__intro" t-esc="t('home_custom.intro')"/>

        <section class="home-custom__group" aria-labelledby="home-custom-shortcuts-title">
          <h2 id="home-custom-shortcuts-title" class="home-custom__title" t-esc="t('home_custom.shortcuts')"/>
          <p id="home-custom-shortcuts-hint" class="home-custom__hint" t-esc="t('home_custom.shortcuts_hint')"/>
          <ul class="home-custom__shortcuts" t-ref="list" aria-describedby="home-custom-shortcuts-hint">
            <li t-foreach="state.prefs.shortcuts" t-as="s" t-key="s.id"
                class="home-custom__shortcut"
                t-att-class="{ 'home-custom__shortcut--off': !s.visible }"
                t-att-data-shortcut="s.id">
              <span class="home-custom__handle" aria-hidden="true"><OptionsIconComponent name="'grip'"/></span>
              <label class="home-custom__name" t-att-for="'home-custom-switch-' + s.id">
                <span class="home-custom__icon" aria-hidden="true" t-esc="icon(s.id)"/>
                <span class="home-custom__name-text">
                  <span t-esc="name(s.id)"/>
                  <span t-if="s.id === 'phone'" class="home-custom__name-hint" t-esc="t('home_custom.phone_hint')"/>
                </span>
              </label>
              <span class="home-custom__controls">
                <button type="button" class="home-custom__move home-custom__move--up"
                        t-att-aria-label="t('home_custom.move_up', { name: name(s.id) })"
                        t-att-aria-disabled="s_first ? 'true' : undefined"
                        t-on-click="() => this.onMoveClick(s.id, -1, 'up')">↑</button>
                <button type="button" class="home-custom__move home-custom__move--down"
                        t-att-aria-label="t('home_custom.move_down', { name: name(s.id) })"
                        t-att-aria-disabled="s_last ? 'true' : undefined"
                        t-on-click="() => this.onMoveClick(s.id, 1, 'down')">↓</button>
                <input type="checkbox" role="switch" class="home-custom__switch"
                       t-att-id="'home-custom-switch-' + s.id"
                       t-att-checked="s.visible"
                       t-on-change="(ev) => this.onShortcutToggle(s.id, ev.target.checked)"/>
              </span>
            </li>
          </ul>
        </section>

        <section class="home-custom__group" aria-labelledby="home-custom-sections-title">
          <h2 id="home-custom-sections-title" class="home-custom__title" t-esc="t('home_custom.sections')"/>
          <label t-foreach="sectionIds" t-as="id" t-key="id" class="options-check home-custom__check">
            <input type="checkbox" role="switch" t-att-data-section="id"
                   t-att-checked="state.prefs.sections[id]"
                   t-on-change="(ev) => this.onSectionToggle(id, ev.target.checked)"/>
            <span t-esc="t(sectionKeys[id])"/>
          </label>
          <div t-if="state.prefs.sections.quickNotes" class="home-custom__choice">
            <p id="home-custom-count-label" class="home-custom__label" t-esc="t('home_custom.quick_notes_count')"/>
            <div class="home-custom__segmented home-custom__segmented--counts" role="radiogroup" aria-labelledby="home-custom-count-label">
              <button t-foreach="quickNoteCounts" t-as="n" t-key="n" type="button" role="radio"
                      class="home-custom__segment" t-att-data-count="n"
                      t-att-aria-checked="state.prefs.quickNotesCount === n ? 'true' : 'false'"
                      t-on-click="() => this.setQuickNotesCount(n)" t-esc="n"/>
            </div>
          </div>
        </section>

        <section class="home-custom__group" aria-labelledby="home-custom-layout-title">
          <h2 id="home-custom-layout-title" class="home-custom__title" t-esc="t('home_custom.layout')"/>
          <div class="home-custom__choice">
            <p id="home-custom-arrangement-label" class="home-custom__label" t-esc="t('home_custom.arrangement')"/>
            <div class="home-custom__segmented home-custom__segmented--two-rows" role="radiogroup"
                 aria-labelledby="home-custom-arrangement-label">
              <button t-foreach="layouts" t-as="layout" t-key="layout" type="button" role="radio"
                      class="home-custom__segment" t-att-data-layout="layout"
                      t-att-aria-checked="state.prefs.layout === layout ? 'true' : 'false'"
                      t-on-click="() => this.setLayout(layout)" t-esc="t('home_custom.layout.' + layout)"/>
            </div>
          </div>
          <div class="home-custom__choice">
            <p id="home-custom-icons-label" class="home-custom__label" t-esc="t('home_custom.icon_size')"/>
            <div class="home-custom__segmented" role="radiogroup" aria-labelledby="home-custom-icons-label">
              <button t-foreach="iconSizes" t-as="size" t-key="size" type="button" role="radio"
                      class="home-custom__segment" t-att-data-icon-size="size"
                      t-att-aria-checked="state.prefs.iconSize === size ? 'true' : 'false'"
                      t-on-click="() => this.setIconSize(size)" t-esc="t('home_custom.icon_size.' + size)"/>
            </div>
          </div>
        </section>

        <button type="button" id="home-custom-reset" class="home-custom__reset"
                t-on-click="onReset" t-esc="t('home_custom.reset')"/>
        <p class="sr-only" aria-live="polite" t-esc="state.announce"/>
      </div>
    </div>
  `;

	static components = { HeadingComponent, OptionsIconComponent };

	sectionIds = HOME_SECTION_IDS;
	sectionKeys = SECTION_KEYS;
	quickNoteCounts = QUICK_NOTE_COUNTS;
	layouts = HOME_LAYOUTS;
	iconSizes = HOME_ICON_SIZES;

	list!: { el: HTMLElement | null };
	/** The control to focus once a move is drawn: the same button of the moved shortcut. */
	private focusAfterMove: { id: HomeShortcutId; side: "up" | "down" } | null = null;

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	setup() {
		this.state = useState({ prefs: homePrefs() as HomePrefs, announce: "" });
		this.list = useRef("list");
		useEffect(
			(el: HTMLElement | null) => {
				if (!el) return;
				const sortable = Sortable.create(el, {
					animation: reducedMotion() ? 0 : 150,
					ghostClass: "home-custom__shortcut--ghost",
					chosenClass: "home-custom__shortcut--dragged",
					handle: ".home-custom__handle",
					onEnd: (evt: any) => this.onSortEnd(evt),
				});
				return () => sortable.destroy?.();
			},
			() => [this.list.el],
		);
		onPatched(() => {
			if (!this.focusAfterMove) return;
			const { id, side } = this.focusAfterMove;
			this.focusAfterMove = null;
			document.querySelector<HTMLElement>(
				`#options-home-component [data-shortcut="${id}"] .home-custom__move--${side}`,
			)?.focus();
		});
	}

	icon(id: HomeShortcutId): string {
		return HOME_SHORTCUT_ICONS[id];
	}

	name(id: HomeShortcutId): string {
		return homeShortcutName(id);
	}

	/** Puts `prefs` in force and stores them; a failed write is logged. */
	private apply(prefs: HomePrefs): void {
		this.state.prefs = prefs;
		saveHomePrefs(this.databaseService, prefs).catch((e) =>
			console.warn("[home] preferences not stored:", e instanceof Error ? e.message : typeof e),
		);
	}

	onShortcutToggle(id: HomeShortcutId, visible: boolean): void {
		this.apply(setShortcutVisible(this.state.prefs, id, visible));
		this.state.announce = this.t(visible ? "home_custom.shown" : "home_custom.hidden", { name: this.name(id) });
	}

	/** Moves the shortcut at `from` to `to`, then announces its new place. */
	moveShortcut(from: number, to: number): void {
		const prefs = moveShortcut(this.state.prefs, from, to);
		if (prefs === this.state.prefs) return;
		const id = this.state.prefs.shortcuts[from].id;
		this.apply(prefs);
		const at = prefs.shortcuts.findIndex((s) => s.id === id);
		this.state.announce = this.t("home_custom.moved", {
			name: this.name(id),
			position: at + 1,
			count: prefs.shortcuts.length,
		});
	}

	/**
	 * Monter (-1) or Descendre (1) moves the shortcut one step: the order
	 * without dragging (WCAG 2.5.7). At either end the shortcut stays in
	 * place; the button says so by aria-disabled and keeps its focus.
	 */
	onMoveClick(id: HomeShortcutId, step: number, side: "up" | "down"): void {
		const from = this.state.prefs.shortcuts.findIndex((s) => s.id === id);
		const to = from + step;
		if (to < 0 || to >= this.state.prefs.shortcuts.length) return;
		this.focusAfterMove = { id, side };
		this.moveShortcut(from, to);
	}

	/**
	 * End of a drag: SortableJS has moved the node itself; it goes back to
	 * its place first, so that Owl alone redraws the list from the state.
	 */
	onSortEnd(evt: { from: HTMLElement; item: HTMLElement; oldIndex: number; newIndex: number }): void {
		const { from, item, oldIndex, newIndex } = evt;
		item.remove();
		from.insertBefore(item, from.children[oldIndex] ?? null);
		if (oldIndex !== newIndex) this.moveShortcut(oldIndex, newIndex);
	}

	onSectionToggle(id: HomeSectionId, on: boolean): void {
		this.apply({ ...this.state.prefs, sections: { ...this.state.prefs.sections, [id]: on } });
	}

	setQuickNotesCount(n: number): void {
		this.apply({ ...this.state.prefs, quickNotesCount: n });
	}

	setLayout(layout: HomeLayout): void {
		this.apply({ ...this.state.prefs, layout });
	}

	setIconSize(iconSize: HomeIconSize): void {
		this.apply({ ...this.state.prefs, iconSize });
	}

	/** After a confirmation, every choice of the page goes back to its default. */
	async onReset(): Promise<void> {
		const { value } = await Dialog.confirm({
			title: this.t("home_custom.reset"),
			message: this.t("home_custom.reset_confirm"),
			okButtonTitle: this.t("home_custom.reset_ok"),
			cancelButtonTitle: this.t("button.cancel"),
		});
		if (!value) return;
		this.apply(defaultHomePrefs());
		this.state.announce = this.t("home_custom.reset_done");
	}
}
