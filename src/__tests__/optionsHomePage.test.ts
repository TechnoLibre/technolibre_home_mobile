// @vitest-environment jsdom
// Options › Personnaliser l'accueil: each switch, move, section, layout and
// reset puts the home preferences in force and stores them; a move by the
// buttons or by a drag is announced, and a button keeps its focus.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
const sortableCreate = vi.hoisted(() => vi.fn((el: HTMLElement, opts: any) => ({ el, opts, destroy: vi.fn() })));
vi.mock("sortablejs", () => ({ Sortable: { create: sortableCreate } }));
vi.mock("../components/heading/heading_component", async () => {
	const { Component, xml } = await import("@odoo/owl");
	class HeadingComponent extends Component {
		static template = xml`<div class="heading-stub"/>`;
	}
	return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { OptionsHomeComponent } from "../components/options/home/options_home_component";
import { t } from "../i18n";
import {
	addOwnShortcut,
	defaultHomePrefs,
	HOME_PREFS_KEY,
	homePrefs,
	joinTarget,
	MAX_OWN_SHORTCUTS,
	saveHomePrefs,
} from "../models/homePrefs";
import { PICKER_LIMIT } from "../components/options/home/options_home_component";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let host: HTMLElement;
let destroy: (() => void) | null = null;
let stored: Map<string, string>;

let notes: object[];

async function mountPage(): Promise<void> {
	const databaseService = { setUserGraphicPref: async (k: string, v: string) => { stored.set(k, v); } };
	const env = {
		databaseService,
		noteService: { getNotes: async () => notes },
		tagService: { getAllTags: async () => [] },
		appService: { getApps: async () => [] },
		syncService: { chat: { conversations: async () => [] } },
	};
	const c: any = await mount(OptionsHomeComponent as any, host, { env } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
}

const rowIds = () => [...host.querySelectorAll<HTMLElement>(".home-custom__shortcut")].map((r) => r.dataset.shortcut);
/** A shortcut's row, matched by its data: an own shortcut's id is no safe selector. */
const row = (id: string) => [...host.querySelectorAll<HTMLElement>(".home-custom__shortcut")].find((r) => r.dataset.shortcut === id)!;
/** Waits, a second at most, until `ready` holds: a kind of target may be read after the first frames. */
async function until(ready: () => boolean): Promise<void> {
	for (let i = 0; i < 50 && !ready(); i++) await flush();
}
const announced = () => host.querySelector("[aria-live]")!.textContent;
const storedPrefs = () => JSON.parse(stored.get(HOME_PREFS_KEY)!);

async function change(input: HTMLInputElement, checked: boolean): Promise<void> {
	input.checked = checked;
	input.dispatchEvent(new Event("change"));
	await settle();
}

beforeEach(async () => {
	host = document.createElement("div");
	document.body.appendChild(host);
	stored = new Map();
	notes = [{ id: "n1", title: "Courses", archived: false }];
	sortableCreate.mockClear();
	vi.mocked(Dialog.confirm).mockClear();
	await saveHomePrefs({ setUserGraphicPref: async () => {} }, defaultHomePrefs());
});

afterEach(() => {
	destroy?.();
	destroy = null;
	host.remove();
});

describe("Options › Personnaliser l'accueil", () => {
	it("lists every shortcut with a named switch, « Nouvelle » off and the others on", async () => {
		await mountPage();
		expect(rowIds()).toEqual(["notes", "new", "calendar", "map", "servers", "chat", "odoo", "phone"]);
		for (const id of rowIds()) {
			const sw = row(id!).querySelector<HTMLInputElement>("input[role=switch]")!;
			expect(sw.checked, id).toBe(id !== "new");
			const label = host.querySelector<HTMLLabelElement>(`label[for="${sw.id}"]`)!;
			expect(label.textContent!.trim(), id).toBeTruthy();
		}
		expect(row("phone").textContent).toContain(t("home_custom.phone_hint"));
	});

	it("shows a shortcut at a switch's touch: in force, stored and announced", async () => {
		await mountPage();
		await change(row("new").querySelector<HTMLInputElement>("input[role=switch]")!, true);
		expect(homePrefs().shortcuts.find((s) => s.id === "new")!.visible).toBe(true);
		expect(storedPrefs().shortcuts[1]).toEqual({ id: "new", visible: true });
		expect(announced()).toBe(t("home_custom.shown", { name: t("label.new") }));
		expect(row("new").classList.contains("home-custom__shortcut--off")).toBe(false);
		await change(row("map").querySelector<HTMLInputElement>("input[role=switch]")!, false);
		expect(announced()).toBe(t("home_custom.hidden", { name: t("map.title") }));
		expect(row("map").classList.contains("home-custom__shortcut--off")).toBe(true);
	});

	it("moves a shortcut by Monter and Descendre, announces its place and keeps the focus on the button", async () => {
		await mountPage();
		const down = row("notes").querySelector<HTMLButtonElement>(".home-custom__move--down")!;
		expect(down.getAttribute("aria-label")).toBe(t("home_custom.move_down", { name: "Notes" }));
		down.focus();
		down.click();
		await settle();
		expect(rowIds().slice(0, 3)).toEqual(["new", "notes", "calendar"]);
		expect(storedPrefs().shortcuts.map((s: any) => s.id).slice(0, 2)).toEqual(["new", "notes"]);
		expect(announced()).toBe(t("home_custom.moved", { name: "Notes", position: 2, count: 8 }));
		expect(document.activeElement).toBe(row("notes").querySelector(".home-custom__move--down"));
		row("notes").querySelector<HTMLButtonElement>(".home-custom__move--up")!.click();
		await settle();
		expect(rowIds()[0]).toBe("notes");
		expect(document.activeElement).toBe(row("notes").querySelector(".home-custom__move--up"));
	});

	it("says by aria-disabled that the ends do not move, and leaves them in place", async () => {
		await mountPage();
		const up = row("notes").querySelector<HTMLButtonElement>(".home-custom__move--up")!;
		const down = row("phone").querySelector<HTMLButtonElement>(".home-custom__move--down")!;
		expect(up.getAttribute("aria-disabled")).toBe("true");
		expect(down.getAttribute("aria-disabled")).toBe("true");
		expect(row("calendar").querySelector(".home-custom__move--up")!.hasAttribute("aria-disabled")).toBe(false);
		up.click();
		down.click();
		await settle();
		expect(rowIds()).toEqual(defaultHomePrefs().shortcuts.map((s) => s.id));
		expect(stored.size).toBe(0);
	});

	it("moves a dragged shortcut by its handle, Owl redrawing the list, and announces it", async () => {
		await mountPage();
		expect(sortableCreate).toHaveBeenCalledTimes(1);
		const [el, opts] = sortableCreate.mock.calls[0];
		expect(el.classList.contains("home-custom__shortcuts")).toBe(true);
		expect(opts.handle).toBe(".home-custom__handle");
		// SortableJS has moved the node; the page puts it back and lets Owl redraw
		const item = row("chat");
		el.insertBefore(item, el.children[0]);
		opts.onEnd({ from: el, item, oldIndex: 5, newIndex: 0 });
		await settle();
		expect(rowIds()).toEqual(["chat", "notes", "new", "calendar", "map", "servers", "odoo", "phone"]);
		expect(announced()).toBe(t("home_custom.moved", { name: t("label.chat"), position: 1, count: 8 }));
		expect(storedPrefs().shortcuts[0].id).toBe("chat");
	});

	it("switches the sections and picks the number of quick-access notes", async () => {
		await mountPage();
		const tags = host.querySelector<HTMLInputElement>('input[data-section="tags"]')!;
		expect(tags.getAttribute("role")).toBe("switch");
		await change(tags, false);
		expect(homePrefs().sections.tags).toBe(false);
		host.querySelector<HTMLButtonElement>('[data-count="8"]')!.click();
		await settle();
		expect(homePrefs().quickNotesCount).toBe(8);
		expect(host.querySelector('[data-count="8"]')!.getAttribute("aria-checked")).toBe("true");
		expect(host.querySelector('[data-count="4"]')!.getAttribute("aria-checked")).toBe("false");
		await change(host.querySelector<HTMLInputElement>('input[data-section="quickNotes"]')!, false);
		expect(host.querySelector("[data-count]")).toBeNull();
		expect(storedPrefs().sections).toEqual({ stats: true, quickNotes: false, tags: false, startup: true });
	});

	it("switches the information cards, each named and announced", async () => {
		await mountPage();
		const input = (id: string) => host.querySelector<HTMLInputElement>(`input[data-widget="${id}"]`)!;
		expect(["event", "sync", "unread", "device"].map((id) => input(id).checked)).toEqual([true, true, false, false]);
		for (const id of ["event", "sync", "unread", "device"]) {
			expect(input(id).getAttribute("role")).toBe("switch");
			expect(input(id).closest("label")!.textContent).toContain(t(`home_widget.${id}.title`));
		}
		await change(input("device"), true);
		expect(homePrefs().widgets.device).toBe(true);
		expect(announced()).toBe(t("home_custom.shown", { name: t("home_widget.device.title") }));
		await change(input("sync"), false);
		expect(announced()).toBe(t("home_custom.hidden", { name: t("home_widget.sync.title") }));
		expect(storedPrefs().widgets).toEqual({ event: true, sync: false, unread: false, device: true });
	});

	it("picks the layout and the icon size as radios", async () => {
		await mountPage();
		const radios = host.querySelectorAll('[role=radiogroup] [role=radio]');
		expect(radios.length).toBe(4 + 4 + 3 + 6);
		host.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
		host.querySelector<HTMLButtonElement>('[data-icon-size="small"]')!.click();
		await settle();
		expect(homePrefs()).toMatchObject({ layout: "list", iconSize: "small" });
		expect(host.querySelector('[data-layout="list"]')!.getAttribute("aria-checked")).toBe("true");
		expect(host.querySelector('[data-layout="grid2"]')!.getAttribute("aria-checked")).toBe("false");
		for (const group of host.querySelectorAll("[role=radiogroup]")) {
			const label = document.getElementById(group.getAttribute("aria-labelledby")!);
			expect(label?.textContent?.trim()).toBeTruthy();
		}
	});

	it("chooses the page at start among six named radios, stored and announced", async () => {
		await mountPage();
		const radio = (page: string) => host.querySelector<HTMLButtonElement>(`#home-custom-start-${page}`)!;
		const pages = [...host.querySelectorAll<HTMLElement>("[data-start-page]")].map((b) => b.dataset.startPage);
		expect(pages).toEqual(["home", "notes", "chat", "calendar", "map", "services"]);
		expect(pages.map((p) => radio(p!).getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false", "false"]);
		const group = radio("home").closest("[role=radiogroup]")!;
		expect(document.getElementById(group.getAttribute("aria-labelledby")!)!.textContent).toBe(t("home_custom.start_page"));
		expect(document.getElementById(group.getAttribute("aria-describedby")!)!.textContent).toBe(t("home_custom.start_page_hint"));
		expect(radio("home").textContent).toContain(t("nav.home"));
		expect(radio("services").textContent).toContain(t("nav.services"));
		expect(radio("chat").textContent).toContain(t("label.chat"));
		for (const p of pages) expect(radio(p!).querySelector("[aria-hidden=true]")).not.toBeNull();
		radio("chat").click();
		await settle();
		expect(homePrefs().startPage).toBe("chat");
		expect(storedPrefs().startPage).toBe("chat");
		expect(radio("chat").getAttribute("aria-checked")).toBe("true");
		expect(radio("home").getAttribute("aria-checked")).toBe("false");
		expect(announced()).toBe(t("home_custom.start_page_set", { name: t("label.chat") }));
	});

	it("restores the defaults after a confirmation, and changes nothing when it is refused", async () => {
		await saveHomePrefs({ setUserGraphicPref: async () => {} }, { ...defaultHomePrefs(), layout: "grid4", quickNotesCount: 2, startPage: "map" });
		await mountPage();
		vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
		host.querySelector<HTMLButtonElement>("#home-custom-reset")!.click();
		await settle();
		expect(Dialog.confirm).toHaveBeenCalledTimes(1);
		expect(homePrefs().layout).toBe("grid4");
		expect(stored.size).toBe(0);
		host.querySelector<HTMLButtonElement>("#home-custom-reset")!.click();
		await settle();
		expect(homePrefs()).toEqual(defaultHomePrefs());
		expect(storedPrefs()).toEqual(defaultHomePrefs());
		expect(host.querySelector('[data-layout="grid2"]')!.getAttribute("aria-checked")).toBe("true");
		expect(host.querySelector("#home-custom-start-home")!.getAttribute("aria-checked")).toBe("true");
		expect(announced()).toBe(t("home_custom.reset_done"));
	});

	it("keeps a change in force when the write fails", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const databaseService = { setUserGraphicPref: async () => { throw new Error("closed"); } };
		const c: any = await mount(OptionsHomeComponent as any, host, { env: { databaseService } } as any);
		destroy = () => c.__owl__.app.destroy();
		await settle();
		host.querySelector<HTMLButtonElement>('[data-layout="grid3"]')!.click();
		await settle();
		expect(homePrefs().layout).toBe("grid3");
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe("Options › Personnaliser l'accueil, own shortcuts", () => {
	const add = () => host.querySelector<HTMLButtonElement>("#home-custom-add");
	const picker = () => host.querySelector<HTMLElement>("#home-custom-picker");
	const picks = () => [...host.querySelectorAll<HTMLButtonElement>(".home-custom__pick")];

	async function openKind(kind: string): Promise<void> {
		add()!.click();
		await settle();
		host.querySelector<HTMLButtonElement>(`[data-kind="${kind}"]`)!.click();
		await until(() => picks().length > 0);
		await settle();
	}

	it("adds a row of Options found by the search: last, stored, announced, the picker closed", async () => {
		await mountPage();
		add()!.click();
		await settle();
		expect(picker()).not.toBeNull();
		expect(document.activeElement).toBe(host.querySelector('[data-kind="note"]'));
		const kinds = [...host.querySelectorAll<HTMLElement>(".home-custom__kind")];
		expect(kinds.map((k) => k.dataset.kind)).toEqual(["note", "tag", "odoo", "options", "chat"]);
		expect(kinds.every((k) => k.getAttribute("role") === "radio")).toBe(true);
		host.querySelector<HTMLButtonElement>('[data-kind="options"]')!.click();
		await until(() => picks().length > 0);
		expect(picks().some((b) => b.dataset.target === "developer")).toBe(false);
		const search = host.querySelector<HTMLInputElement>("#home-custom-search")!;
		expect(host.querySelector(`label[for="${search.id}"]`)!.textContent).toBe(t("home_custom.own.search"));
		search.value = "LANGUE";
		search.dispatchEvent(new Event("input"));
		await settle();
		expect(picks().map((b) => b.dataset.target)).toEqual(["language"]);
		picks()[0].click();
		await settle();
		expect(rowIds().at(-1)).toBe("options:language");
		expect(storedPrefs().shortcuts.at(-1)).toEqual({ id: "options:language", visible: true, own: { kind: "options", target: "language" } });
		expect(announced()).toBe(t("home_custom.own.added", { name: t("options.language") }));
		expect(picker()).toBeNull();
		expect(document.activeElement).toBe(add());
		const own = row("options:language");
		expect(own.querySelector("input[role=switch]")).toBeNull();
		expect(own.textContent).toContain(t("options.language"));
		expect(own.textContent).toContain(t("home_custom.own.kind.options"));
	});

	it("marks a target already on the home page and does not add it twice", async () => {
		await saveHomePrefs({ setUserGraphicPref: async () => {} }, addOwnShortcut(defaultHomePrefs(), { kind: "note", target: "n1" }));
		await mountPage();
		await openKind("note");
		const [pick] = picks();
		expect(pick.getAttribute("aria-disabled")).toBe("true");
		expect(pick.textContent).toContain(t("home_custom.own.already"));
		pick.click();
		await settle();
		expect(stored.size).toBe(0);
		expect(homePrefs().shortcuts.filter((s) => s.own)).toHaveLength(1);
	});

	it("lists PICKER_LIMIT targets at most, and says how many more the search narrows", async () => {
		notes = Array.from({ length: PICKER_LIMIT + 7 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, archived: false }));
		await mountPage();
		await openKind("note");
		expect(picks()).toHaveLength(PICKER_LIMIT);
		expect(picker()!.textContent).toContain(t("home_custom.own.more", { count: 7 }));
	});

	it("says when a kind has nothing to add, and closes", async () => {
		await mountPage();
		add()!.click();
		await settle();
		host.querySelector<HTMLButtonElement>('[data-kind="chat"]')!.click();
		await until(() => picker()!.textContent!.includes(t("home_custom.own.none")));
		expect(picker()!.textContent).toContain(t("home_custom.own.none"));
		host.querySelector<HTMLButtonElement>("#home-custom-picker-close")!.click();
		await settle();
		expect(picker()).toBeNull();
		expect(document.activeElement).toBe(add());
	});

	it("names a row's target, says one gone, and removes an own shortcut by its named button", async () => {
		let p = addOwnShortcut(defaultHomePrefs(), { kind: "note", target: "n1" });
		p = addOwnShortcut(p, { kind: "note", target: joinTarget(["deleted"]) });
		await saveHomePrefs({ setUserGraphicPref: async () => {} }, p);
		await mountPage();
		await until(() => row("note:n1").textContent!.includes("Courses"));
		const gone = row("note:deleted");
		expect(gone.querySelector(".home-custom__name-hint--missing")!.textContent).toBe(t("home_custom.own.missing_hint"));
		expect(gone.querySelector(".home-custom__icon")!.textContent).toBe("⚠️");
		const remove = gone.querySelector<HTMLButtonElement>(".home-custom__remove")!;
		expect(remove.getAttribute("aria-label")).toBe(t("home_custom.own.remove", { name: "Note" }));
		remove.click();
		await settle();
		expect(rowIds()).not.toContain("note:deleted");
		expect(storedPrefs().shortcuts.filter((s: any) => s.own).map((s: any) => s.id)).toEqual(["note:n1"]);
		expect(announced()).toBe(t("home_custom.own.removed", { name: "Note" }));
		expect(row("note:n1").querySelector(".home-custom__move--up")!.getAttribute("aria-label"))
			.toBe(t("home_custom.move_up", { name: "Courses" }));
	});

	it("refuses a new one past MAX_OWN_SHORTCUTS, and says why", async () => {
		let p = defaultHomePrefs();
		for (let i = 0; i < MAX_OWN_SHORTCUTS; i++) p = addOwnShortcut(p, { kind: "tag", target: `t${i}` });
		await saveHomePrefs({ setUserGraphicPref: async () => {} }, p);
		await mountPage();
		expect(add()!.getAttribute("aria-disabled")).toBe("true");
		expect(host.querySelector(`#${add()!.getAttribute("aria-describedby")}`)!.textContent)
			.toBe(t("home_custom.own.cap", { max: MAX_OWN_SHORTCUTS }));
		add()!.click();
		await settle();
		expect(picker()).toBeNull();
	});
});
