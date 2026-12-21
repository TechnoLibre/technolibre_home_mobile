import { onMounted, onPatched, useEffect, useRef, useState, xml } from "@odoo/owl";
import { Sortable } from "sortablejs";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import { homeShortcutName } from "../../home/home_shortcuts";
import { t } from "../../../i18n";
import { ownKindName, resolveOwnShortcuts, targetChoices, type ResolvedTarget, type TargetChoice } from "../../home/home_targets";
import {
	addOwnShortcut,
	defaultHomePrefs,
	HOME_ICON_SIZES,
	HOME_LAYOUTS,
	HOME_SECTION_IDS,
	HOME_SHORTCUT_ICONS,
	HOME_WIDGET_ICONS,
	HOME_WIDGET_IDS,
	homePrefs,
	MAX_OWN_SHORTCUTS,
	moveShortcut,
	OWN_SHORTCUT_ICONS,
	OWN_SHORTCUT_KINDS,
	ownShortcutCount,
	ownShortcutId,
	QUICK_NOTE_COUNTS,
	removeOwnShortcut,
	saveHomePrefs,
	setShortcutVisible,
	START_PAGE_ICONS,
	START_PAGES,
	type HomeIconSize,
	type HomeLayout,
	type HomePrefs,
	type HomeSectionId,
	type HomeShortcutId,
	type HomeShortcutPref,
	type HomeWidgetId,
	type OwnShortcutKind,
	type StartPage,
} from "../../../models/homePrefs";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/** The translation key of each section's switch. */
const SECTION_KEYS: Record<HomeSectionId, string> = {
	stats: "home_custom.section.stats",
	quickNotes: "home_custom.section.quick_notes",
	tags: "home_custom.section.tags",
	startup: "home_custom.section.startup",
};

/** The name of each start page: the navigation's for the home page and Services, the shortcut's for the others. */
export function startPageName(page: StartPage): string {
	if (page === "home") return t("nav.home");
	if (page === "services") return t("nav.services");
	return homeShortcutName(page);
}

/** The most targets the picker lists at once; the search narrows the rest. */
export const PICKER_LIMIT = 50;

/** A text folded for the search: lower case, without accents. */
function fold(text: string): string {
	return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** The picker that adds an own shortcut: closed, or open on a kind and its targets. */
interface PickerState {
	open: boolean;
	kind: OwnShortcutKind | null;
	query: string;
	/** The targets of the kind; null while they are read. */
	choices: TargetChoice[] | null;
	/** True when the targets could not be read. */
	failed: boolean;
}

const CLOSED_PICKER: PickerState = { open: false, kind: null, query: "", choices: null, failed: false };

/** True when motion is to be avoided: the system's setting or the app's (Options › Apparence). */
function reducedMotion(): boolean {
	return document.documentElement.dataset.reduceMotion === "true"
		|| (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Options › Affichage › Personnaliser l'accueil: which shortcuts the home
 * page shows and in what order, the user's own shortcuts to a note, a tag,
 * an Odoo application, a row of Options or a conversation, its information
 * cards, its sections, the number of quick-access notes, the layout of the
 * shortcuts and the size of their icons; and the page the app opens on,
 * applied at the next start (startPage.ts).
 *
 * Every change is in force at once (homePrefs) and stored; a failed write
 * is logged, the change staying in force until the app closes. A shortcut
 * moves by its Monter and Descendre buttons, which keep the focus, or by
 * dragging its handle (SortableJS); either move is announced in a polite
 * live region, as are the shortcut shown or hidden and the reset.
 *
 * An own shortcut is added from a picker: a kind, then a target among
 * those read from the phone (home_targets.ts), filtered by a search; it
 * goes last and is announced. Its row has a remove button in place of the
 * switch, and says « introuvable » when its target is gone.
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
              <div t-if="s.own" class="home-custom__name">
                <span class="home-custom__icon" aria-hidden="true" t-esc="icon(s)"/>
                <span class="home-custom__name-text">
                  <span t-esc="name(s)"/>
                  <span class="home-custom__name-hint"
                        t-att-class="{ 'home-custom__name-hint--missing': isMissing(s) }" t-esc="ownHint(s)"/>
                </span>
              </div>
              <label t-else="" class="home-custom__name" t-att-for="'home-custom-switch-' + s.id">
                <span class="home-custom__icon" aria-hidden="true" t-esc="icon(s)"/>
                <span class="home-custom__name-text">
                  <span t-esc="name(s)"/>
                  <span t-if="s.id === 'phone'" class="home-custom__name-hint" t-esc="t('home_custom.phone_hint')"/>
                </span>
              </label>
              <span class="home-custom__controls">
                <button type="button" class="home-custom__move home-custom__move--up"
                        t-att-aria-label="t('home_custom.move_up', { name: name(s) })"
                        t-att-aria-disabled="s_first ? 'true' : undefined"
                        t-on-click="() => this.onMoveClick(s.id, -1, 'up')">↑</button>
                <button type="button" class="home-custom__move home-custom__move--down"
                        t-att-aria-label="t('home_custom.move_down', { name: name(s) })"
                        t-att-aria-disabled="s_last ? 'true' : undefined"
                        t-on-click="() => this.onMoveClick(s.id, 1, 'down')">↓</button>
                <button t-if="s.own" type="button" class="home-custom__move home-custom__remove"
                        t-att-aria-label="t('home_custom.own.remove', { name: name(s) })"
                        t-on-click="() => this.onRemove(s.id)">✕</button>
                <input t-else="" type="checkbox" role="switch" class="home-custom__switch"
                       t-att-id="'home-custom-switch-' + s.id"
                       t-att-checked="s.visible"
                       t-on-change="(ev) => this.onShortcutToggle(s.id, ev.target.checked)"/>
              </span>
            </li>
          </ul>

          <button t-if="!state.picker.open" type="button" id="home-custom-add" class="home-custom__add"
                  t-att-aria-disabled="atCap ? 'true' : undefined"
                  t-att-aria-describedby="atCap ? 'home-custom-cap' : undefined"
                  t-on-click="openPicker" t-esc="t('home_custom.own.add')"/>
          <p t-if="atCap" id="home-custom-cap" class="home-custom__hint" t-esc="t('home_custom.own.cap', { max: maxOwn })"/>
          <div t-if="state.picker.open" id="home-custom-picker" class="home-custom__picker"
               role="group" aria-labelledby="home-custom-picker-title">
            <h3 id="home-custom-picker-title" class="home-custom__label" t-esc="t('home_custom.own.add')"/>
            <p id="home-custom-kind-label" class="home-custom__picker-hint" t-esc="t('home_custom.own.kind_label')"/>
            <div class="home-custom__segmented home-custom__segmented--two-rows" role="radiogroup"
                 aria-labelledby="home-custom-kind-label">
              <button t-foreach="ownKinds" t-as="kind" t-key="kind" type="button" role="radio"
                      class="home-custom__segment home-custom__kind" t-att-data-kind="kind"
                      t-att-id="'home-custom-kind-' + kind"
                      t-att-aria-checked="state.picker.kind === kind ? 'true' : 'false'"
                      t-on-click="() => this.chooseKind(kind)">
                <span aria-hidden="true" t-esc="kindIcon(kind)"/>
                <span t-esc="kindName(kind)"/>
              </button>
            </div>
            <t t-if="state.picker.kind">
              <label class="home-custom__search-label" for="home-custom-search" t-esc="t('home_custom.own.search')"/>
              <input id="home-custom-search" type="search" class="home-custom__search" autocomplete="off"
                     t-att-value="state.picker.query"
                     t-on-input="onSearch"/>
              <p t-if="state.picker.failed" class="home-custom__picker-hint" role="status" t-esc="t('home_custom.own.unreadable')"/>
              <p t-elif="state.picker.choices === null" class="home-custom__picker-hint" role="status" t-esc="t('home_custom.own.reading')"/>
              <p t-elif="!pickerChoices.length" class="home-custom__picker-hint" role="status" t-esc="t('home_custom.own.none')"/>
              <ul t-else="" class="home-custom__picks" t-att-aria-label="kindName(state.picker.kind)">
                <li t-foreach="pickerChoices" t-as="c" t-key="c.target">
                  <button type="button" class="home-custom__pick" t-att-data-target="c.target"
                          t-att-id="'home-custom-pick-' + c.target"
                          t-att-aria-disabled="isAdded(c) ? 'true' : undefined"
                          t-on-click="() => this.onPick(c)">
                    <span class="home-custom__pick-label" t-esc="c.label"/>
                    <span t-if="c.detail" class="home-custom__pick-detail" t-esc="c.detail"/>
                    <span t-if="isAdded(c)" class="home-custom__pick-detail" t-esc="'✓ ' + t('home_custom.own.already')"/>
                  </button>
                </li>
              </ul>
              <p t-if="moreChoices > 0" class="home-custom__picker-hint" t-esc="t('home_custom.own.more', { count: moreChoices })"/>
            </t>
            <button type="button" id="home-custom-picker-close" class="home-custom__picker-close"
                    t-on-click="closePicker" t-esc="t('button.close')"/>
          </div>
        </section>

        <section class="home-custom__group" aria-labelledby="home-custom-widgets-title">
          <h2 id="home-custom-widgets-title" class="home-custom__title" t-esc="t('home_custom.widgets')"/>
          <p id="home-custom-widgets-hint" class="home-custom__hint" t-esc="t('home_custom.widgets_hint')"/>
          <label t-foreach="widgetIds" t-as="id" t-key="id" class="options-check home-custom__check home-custom__widget">
            <input type="checkbox" role="switch" t-att-data-widget="id" t-att-id="'home-custom-widget-' + id"
                   aria-describedby="home-custom-widgets-hint"
                   t-att-checked="state.prefs.widgets[id]"
                   t-on-change="(ev) => this.onWidgetToggle(id, ev.target.checked)"/>
            <span class="home-custom__widget-name">
              <span class="home-custom__icon" aria-hidden="true" t-esc="widgetIcons[id]"/>
              <span class="home-custom__name-text">
                <span t-esc="t('home_widget.' + id + '.title')"/>
                <span class="home-custom__name-hint" t-esc="t('home_custom.widget_hint.' + id)"/>
              </span>
            </span>
          </label>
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

        <section class="home-custom__group" aria-labelledby="home-custom-start-title">
          <h2 id="home-custom-start-title" class="home-custom__title" t-esc="t('home_custom.start_page')"/>
          <p id="home-custom-start-hint" class="home-custom__hint" t-esc="t('home_custom.start_page_hint')"/>
          <div class="home-custom__segmented home-custom__segmented--two-rows" role="radiogroup"
               aria-labelledby="home-custom-start-title" aria-describedby="home-custom-start-hint">
            <button t-foreach="startPages" t-as="page" t-key="page" type="button" role="radio"
                    class="home-custom__segment home-custom__start" t-att-data-start-page="page"
                    t-att-id="'home-custom-start-' + page"
                    t-att-aria-checked="state.prefs.startPage === page ? 'true' : 'false'"
                    t-on-click="() => this.setStartPage(page)">
              <span aria-hidden="true" t-esc="startPageIcons[page]"/>
              <span t-esc="startPageName(page)"/>
            </button>
          </div>
        </section>

        <button type="button" id="home-custom-reset" class="home-custom__reset"
                t-on-click="onReset" t-esc="t('home_custom.reset')"/>
        <p class="sr-only" aria-live="polite" t-esc="state.announce"/>
      </div>
    </div>
  `;

	static components = { HeadingComponent, OptionsIconComponent };

	widgetIds = HOME_WIDGET_IDS;
	widgetIcons = HOME_WIDGET_ICONS;
	sectionIds = HOME_SECTION_IDS;
	sectionKeys = SECTION_KEYS;
	quickNoteCounts = QUICK_NOTE_COUNTS;
	layouts = HOME_LAYOUTS;
	iconSizes = HOME_ICON_SIZES;
	ownKinds = OWN_SHORTCUT_KINDS;
	startPages = START_PAGES;
	startPageIcons = START_PAGE_ICONS;
	startPageName = startPageName;
	maxOwn = MAX_OWN_SHORTCUTS;

	list!: { el: HTMLElement | null };
	/** The control to focus once a move is drawn: the same button of the moved shortcut. */
	private focusAfterMove: { id: string; side: "up" | "down" } | null = null;
	/** The control to focus once the picker opens or closes. */
	private focusAfterPicker: string | null = null;

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	setup() {
		this.state = useState({
			prefs: homePrefs() as HomePrefs,
			announce: "",
			/** What each own shortcut leads to, by id; absent until read. */
			own: {} as Record<string, ResolvedTarget>,
			picker: { ...CLOSED_PICKER } as PickerState,
		});
		onMounted(() => this.loadOwnTargets());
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
			if (this.focusAfterPicker) {
				const selector = this.focusAfterPicker;
				this.focusAfterPicker = null;
				document.querySelector<HTMLElement>(selector)?.focus();
			}
			if (!this.focusAfterMove) return;
			const { id, side } = this.focusAfterMove;
			this.focusAfterMove = null;
			// An own shortcut's id holds any character: the row is matched by its data, not in a selector
			const row = [...document.querySelectorAll<HTMLElement>("#options-home-component [data-shortcut]")]
				.find((el) => el.dataset.shortcut === id);
			row?.querySelector<HTMLElement>(`.home-custom__move--${side}`)?.focus();
		});
	}

	/** The services the own shortcuts' targets are read from. */
	private get targetServices() {
		return {
			noteService: this.noteService,
			tagService: this.tagService,
			appService: this.appService,
			chatService: this.chatService,
		};
	}

	/** Reads what the own shortcuts lead to; a failure leaves them named after their kind. */
	async loadOwnTargets(): Promise<void> {
		const owns = this.state.prefs.shortcuts.flatMap((s: HomeShortcutPref) => (s.own ? [s.own] : []));
		if (owns.length === 0) return;
		try {
			this.state.own = Object.fromEntries(await resolveOwnShortcuts(owns, this.targetServices));
		} catch (e) {
			console.warn("[home] own shortcuts not read:", e instanceof Error ? e.message : typeof e);
		}
	}

	icon(s: HomeShortcutPref): string {
		if (s.own) return this.isMissing(s) ? "⚠️" : OWN_SHORTCUT_ICONS[s.own.kind];
		return HOME_SHORTCUT_ICONS[s.id];
	}

	/** A shortcut's name: a built-in one's, an own one's target once read, its kind's until then or when gone. */
	name(s: HomeShortcutPref): string {
		if (!s.own) return homeShortcutName(s.id);
		const resolved = this.state.own[s.id];
		return resolved?.state === "found" ? resolved.choice.label : ownKindName(s.own.kind);
	}

	isMissing(s: HomeShortcutPref): boolean {
		return this.state.own[s.id]?.state === "missing";
	}

	/** The line under an own shortcut's name: its kind, or that its target is gone, its icon a warning sign. */
	ownHint(s: HomeShortcutPref): string {
		if (!s.own) return "";
		return this.isMissing(s) ? this.t("home_custom.own.missing_hint") : ownKindName(s.own.kind);
	}

	kindName(kind: OwnShortcutKind): string {
		return ownKindName(kind);
	}

	kindIcon(kind: OwnShortcutKind): string {
		return OWN_SHORTCUT_ICONS[kind];
	}

	/** True when the home page holds as many own shortcuts as it may. */
	get atCap(): boolean {
		return ownShortcutCount(this.state.prefs) >= MAX_OWN_SHORTCUTS;
	}

	/** The targets the picker offers for its search, PICKER_LIMIT at most. */
	get pickerChoices(): TargetChoice[] {
		return this.matchingChoices.slice(0, PICKER_LIMIT);
	}

	/** The targets matching the search beyond those listed. */
	get moreChoices(): number {
		return Math.max(0, this.matchingChoices.length - PICKER_LIMIT);
	}

	private get matchingChoices(): TargetChoice[] {
		const { choices, query }: PickerState = this.state.picker;
		const q = fold(query.trim());
		return (choices ?? []).filter((c) => c.offered && (!q || fold(`${c.label} ${c.detail}`).includes(q)));
	}

	/** Whether the home page already holds a shortcut to the target. */
	isAdded(c: TargetChoice): boolean {
		const kind = this.state.picker.kind;
		return !!kind && this.state.prefs.shortcuts.some((s: HomeShortcutPref) => s.id === ownShortcutId({ kind, target: c.target }));
	}

	onSearch(ev: Event): void {
		this.state.picker.query = (ev.target as HTMLInputElement).value;
	}

	openPicker(): void {
		if (this.atCap) return;
		this.state.picker = { ...CLOSED_PICKER, open: true };
		this.focusAfterPicker = "#home-custom-picker .home-custom__kind";
	}

	closePicker(): void {
		this.state.picker = { ...CLOSED_PICKER };
		this.focusAfterPicker = "#home-custom-add";
	}

	/** Shows the targets of `kind`, read from the phone; a failed read says so in the picker. */
	async chooseKind(kind: OwnShortcutKind): Promise<void> {
		if (this.state.picker.kind === kind && !this.state.picker.failed) return;
		this.state.picker = { ...this.state.picker, kind, query: "", choices: null, failed: false };
		try {
			const choices = await targetChoices(kind, this.targetServices);
			if (this.state.picker.kind === kind) this.state.picker.choices = choices;
		} catch (e) {
			console.warn(`[home] ${kind} targets not read:`, e instanceof Error ? e.message : typeof e);
			if (this.state.picker.kind === kind) this.state.picker.failed = true;
		}
	}

	/** Adds a shortcut to the target last on the home page, then closes the picker and announces it. */
	onPick(c: TargetChoice): void {
		const kind = this.state.picker.kind;
		if (!kind || this.isAdded(c)) return;
		const own = { kind, target: c.target };
		const prefs = addOwnShortcut(this.state.prefs, own);
		if (prefs === this.state.prefs) return;
		this.state.own = { ...this.state.own, [ownShortcutId(own)]: { state: "found", choice: c } };
		this.apply(prefs);
		this.closePicker();
		this.state.announce = this.t("home_custom.own.added", { name: c.label });
	}

	/** Takes the own shortcut `id` off the home page; the focus goes to the add button. */
	onRemove(id: string): void {
		const s = this.state.prefs.shortcuts.find((p: HomeShortcutPref) => p.id === id);
		if (!s?.own) return;
		const name = this.name(s);
		this.apply(removeOwnShortcut(this.state.prefs, id));
		this.focusAfterPicker = "#home-custom-add";
		this.state.announce = this.t("home_custom.own.removed", { name });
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
		this.state.announce = this.t(visible ? "home_custom.shown" : "home_custom.hidden", { name: homeShortcutName(id) });
	}

	/** Moves the shortcut at `from` to `to`, then announces its new place. */
	moveShortcut(from: number, to: number): void {
		const prefs = moveShortcut(this.state.prefs, from, to);
		if (prefs === this.state.prefs) return;
		const moved = this.state.prefs.shortcuts[from];
		this.apply(prefs);
		const at = prefs.shortcuts.findIndex((s) => s.id === moved.id);
		this.state.announce = this.t("home_custom.moved", {
			name: this.name(moved),
			position: at + 1,
			count: prefs.shortcuts.length,
		});
	}

	/**
	 * Monter (-1) or Descendre (1) moves the shortcut one step: the order
	 * without dragging (WCAG 2.5.7). At either end the shortcut stays in
	 * place; the button says so by aria-disabled and keeps its focus.
	 */
	onMoveClick(id: string, step: number, side: "up" | "down"): void {
		const from = this.state.prefs.shortcuts.findIndex((s: HomeShortcutPref) => s.id === id);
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

	/** Switches an information card on or off, and announces it. */
	onWidgetToggle(id: HomeWidgetId, on: boolean): void {
		this.apply({ ...this.state.prefs, widgets: { ...this.state.prefs.widgets, [id]: on } });
		const name = this.t(`home_widget.${id}.title`);
		this.state.announce = this.t(on ? "home_custom.shown" : "home_custom.hidden", { name });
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

	/** Chooses the page the app opens on at its next start, and announces it. */
	setStartPage(page: StartPage): void {
		if (this.state.prefs.startPage === page) return;
		this.apply({ ...this.state.prefs, startPage: page });
		this.state.announce = this.t("home_custom.start_page_set", { name: startPageName(page) });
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
		this.state.picker = { ...CLOSED_PICKER };
		this.state.announce = this.t("home_custom.reset_done");
	}
}
