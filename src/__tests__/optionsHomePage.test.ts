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
import { defaultHomePrefs, HOME_PREFS_KEY, homePrefs, saveHomePrefs } from "../models/homePrefs";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let host: HTMLElement;
let destroy: (() => void) | null = null;
let stored: Map<string, string>;

async function mountPage(): Promise<void> {
	const databaseService = { setUserGraphicPref: async (k: string, v: string) => { stored.set(k, v); } };
	const c: any = await mount(OptionsHomeComponent as any, host, { env: { databaseService } } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
}

const rowIds = () => [...host.querySelectorAll<HTMLElement>(".home-custom__shortcut")].map((r) => r.dataset.shortcut);
const row = (id: string) => host.querySelector<HTMLElement>(`[data-shortcut="${id}"]`)!;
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

	it("picks the layout and the icon size as radios", async () => {
		await mountPage();
		const radios = host.querySelectorAll('[role=radiogroup] [role=radio]');
		expect(radios.length).toBe(4 + 4 + 3);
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

	it("restores the defaults after a confirmation, and changes nothing when it is refused", async () => {
		await saveHomePrefs({ setUserGraphicPref: async () => {} }, { ...defaultHomePrefs(), layout: "grid4", quickNotesCount: 2 });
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
