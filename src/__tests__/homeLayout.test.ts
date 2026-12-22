// @vitest-environment jsdom
// The home page draws from the home preferences (models/homePrefs.ts): its
// shortcuts in their order, the hidden ones left out, its sections, the
// number of quick-access notes, the layout and the icon size.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../plugins/smsGatewayPlugin", () => ({
	SmsGatewayPlugin: { getCapabilities: async () => ({ dialerRoleHeld: (globalThis as any).__dialer === true }) },
}));
const openOdooApplication = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../utils/openOdooApplication", () => ({ openOdooApplication }));

import { EventBus, mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { HomeComponent } from "../components/home/home_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import {
	addOwnShortcut,
	defaultHomePrefs,
	HOME_PREFS_KEY,
	homePrefs,
	joinTarget,
	moveShortcut,
	saveHomePrefs,
	setShortcutVisible,
	type HomePrefs,
} from "../models/homePrefs";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const NOTES = Array.from({ length: 9 }, (_, i) => ({
	id: `n${i}`, title: `Note ${i}`, priority: i === 0 ? 1 : 3, archived: false, tags: [], entries: [],
}));

let host: HTMLElement;
let destroy: (() => void) | null = null;
let navigations: string[];
let stored: Map<string, string>;

async function mountHome(prefs: HomePrefs): Promise<void> {
	await saveHomePrefs({ setUserGraphicPref: async () => {} }, prefs);
	const eventBus = new EventBus();
	eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => navigations.push(e.detail.url));
	const env = {
		eventBus,
		noteService: { getNotes: async () => NOTES, getNewId: () => "fresh" },
		appService: { getApps: async () => [{}, {}] },
		serverService: { getServers: async () => [{}] },
		tagService: {
			getRootTags: async () => [{ id: "t1", name: "Travail", color: "#123456" }],
			getAllTags: async () => [{ id: "t1", name: "Travail", color: "#123456" }],
		},
		deploymentService: { deployments: [] },
		databaseService: {
			setUserGraphicPref: async (k: string, v: string) => { stored.set(k, v); },
			getAllNotePerServerStatuses: async () => [],
			getAllNoteLinks: async () => [],
		},
		syncService: { chat: { unreadTotal: async () => 3 }, calendar: { cached: async () => [], knownUid: async () => null } },
	};
	const c: any = await mount(HomeComponent as any, host, { env } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
}

const cards = () => [...host.querySelectorAll<HTMLElement>(".home-action-card")];
const cardIds = () => cards().map((c) => c.dataset.shortcut);
/** The card of a shortcut, matched by its data: an own shortcut's id is no safe selector. */
const card = (id: string) => cards().find((c) => c.dataset.shortcut === id)!;
/** Waits, a second at most, until `ready` holds: an own shortcut's kind may be read after the first frames. */
async function until(ready: () => boolean): Promise<void> {
	for (let i = 0; i < 50 && !ready(); i++) await flush();
}

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	navigations = [];
	stored = new Map();
	openOdooApplication.mockClear();
	vi.mocked(Dialog.confirm).mockClear();
	(globalThis as any).__dialer = false;
});

afterEach(async () => {
	destroy?.();
	destroy = null;
	host.remove();
	await saveHomePrefs({ setUserGraphicPref: async () => {} }, defaultHomePrefs());
});

describe("home page from its preferences", () => {
	it("by default shows every shortcut but « Nouvelle », and « Téléphone » only with the dialer role", async () => {
		await mountHome(defaultHomePrefs());
		expect(cardIds()).toEqual(["notes", "calendar", "map", "servers", "chat", "odoo", "media"]);
		destroy?.();
		(globalThis as any).__dialer = true;
		await mountHome(defaultHomePrefs());
		expect(cardIds()).toEqual(["notes", "calendar", "map", "servers", "chat", "odoo", "phone", "media"]);
	});

	it("follows the stored order and visibility, « Nouvelle » marked by the accent", async () => {
		let p = setShortcutVisible(defaultHomePrefs(), "new", true);
		p = setShortcutVisible(p, "map", false);
		p = moveShortcut(p, 5, 0);
		await mountHome(p);
		expect(cardIds()).toEqual(["chat", "notes", "new", "calendar", "servers", "odoo", "media"]);
		const fresh = card("new");
		expect(fresh.classList.contains("home-action-card--accent")).toBe(true);
		expect(fresh.getAttribute("aria-label")).toBe(t("button.new_note"));
	});

	it("keeps each card's name, badge and page", async () => {
		const p = setShortcutVisible(defaultHomePrefs(), "new", true);
		await mountHome(p);
		const badge = (id: string) => host.querySelector(`[data-shortcut="${id}"] .home-action-card__badge`)?.textContent;
		expect(badge("notes")).toBe("9");
		expect(badge("odoo")).toBe("2");
		expect(badge("servers")).toBe("1");
		expect(badge("chat")).toBe("3");
		expect(host.querySelector('[data-shortcut="chat"] .home-action-card__badge--unread')).not.toBeNull();
		expect(badge("calendar")).toBeUndefined();
		for (const c of cards()) {
			expect(c.getAttribute("aria-label")?.trim(), c.dataset.shortcut).toBeTruthy();
			// A button of its own, in an item of the list: TalkBack says « bouton » and reads its name
			expect(c.tagName).toBe("BUTTON");
			expect(c.getAttribute("role")).toBeNull();
			expect(c.parentElement!.tagName).toBe("LI");
			expect(c.parentElement!.parentElement!.id).toBe("home-actions");
			c.click();
		}
		expect(navigations).toEqual(["/notes", "/note/fresh", "/activities", "/map", "/applications", "/chat", "/applications", "/media"]);
	});

	it.each(["grid2", "grid3", "grid4", "list"] as const)("lays the shortcuts out as %s", async (layout) => {
		await mountHome({ ...defaultHomePrefs(), layout, iconSize: "large" });
		const grid = host.querySelector("#home-actions")!;
		expect(grid.classList.contains(`home-actions--${layout}`)).toBe(true);
		expect(grid.classList.contains("home-actions--icons-large")).toBe(true);
	});

	it("shows only the sections switched on, and as many quick-access notes as chosen", async () => {
		await mountHome({ ...defaultHomePrefs(), quickNotesCount: 6 });
		expect(host.querySelector("#home-stats")).not.toBeNull();
		expect(host.querySelector("#home-tags")).not.toBeNull();
		expect(host.querySelector("#startup-time")).not.toBeNull();
		expect(host.querySelectorAll(".home-quick-note")).toHaveLength(6);
		destroy?.();
		await mountHome({ ...defaultHomePrefs(), sections: { stats: false, quickNotes: false, tags: false, startup: false } });
		for (const id of ["#home-stats", "#home-quick-notes", "#home-tags", "#startup-time"]) {
			expect(host.querySelector(id), id).toBeNull();
		}
		expect(cards().length).toBeGreaterThan(0);
	});

	it("shows the information cards switched on between the shortcuts and the sections, none when all are off", async () => {
		await mountHome(defaultHomePrefs());
		await until(() => !host.textContent!.includes(t("home_widget.reading")));
		const ids = [...host.querySelectorAll("#home-widgets > section")].map((s) => s.id);
		expect(ids).toEqual(["home-widget-event", "home-widget-sync"]);
		const order = [...host.querySelectorAll("#home-actions, #home-widgets, #home-quick-notes")].map((e) => e.id);
		expect(order).toEqual(["home-actions", "home-widgets", "home-quick-notes"]);
		expect(host.querySelector("#home-widget-sync")!.textContent).toContain(t("home_widget.sync.none"));
		destroy?.();
		await mountHome({ ...defaultHomePrefs(), widgets: { event: false, sync: false, unread: false, device: false } });
		expect(host.querySelector("#home-widgets")).toBeNull();
	});

	it("with every shortcut hidden, offers the page that shows them again", async () => {
		const p = { ...defaultHomePrefs(), shortcuts: defaultHomePrefs().shortcuts.map((s) => (s.own === undefined ? { ...s, visible: false } : s)) };
		await mountHome(p);
		expect(host.querySelector("#home-actions")).toBeNull();
		const button = host.querySelector<HTMLButtonElement>("#home-customize")!;
		expect(button.textContent).toBe(t("home_custom.title"));
		button.click();
		expect(navigations).toEqual(["/options/home"]);
	});
});

describe("own shortcuts on the home page", () => {
	const note = { kind: "note" as const, target: joinTarget(["n3"]) };
	const tag = { kind: "tag" as const, target: joinTarget(["t1"]) };
	const gone = { kind: "note" as const, target: joinTarget(["deleted"]) };
	const page = { kind: "options" as const, target: joinTarget(["language"]) };

	it("show in their place among the others, named by their target and kind, opening it", async () => {
		let p = [note, tag, page].reduce(addOwnShortcut, defaultHomePrefs());
		p = moveShortcut(p, 9, 0);
		await mountHome(p);
		expect(cardIds()).toEqual(["note:n3", "notes", "calendar", "map", "servers", "chat", "odoo", "media", "tag:t1", "options:language"]);
		const el = card("note:n3");
		await until(() => el.textContent !== "📄Note");
		expect(el.querySelector(".home-action-card__label")!.textContent).toBe("Note 3");
		expect(el.querySelector(".home-action-card__label--own")).not.toBeNull();
		expect(el.getAttribute("aria-label")).toBe("Note 3, Note");
		expect(el.id).toBe("home-shortcut-note:n3");
		el.click();
		card("tag:t1").click();
		card("options:language").click();
		expect(navigations).toEqual(["/note/n3", "/tags/t1", "/options/language"]);
	});

	it("open an Odoo application logged in", async () => {
		const app = { kind: "odoo" as const, target: joinTarget(["https://erp.example.org", "demo"]) };
		const p = addOwnShortcut(defaultHomePrefs(), app);
		await mountHome(p);
		// The test's applications have no address: the shortcut's target is gone
		expect(card("odoo:" + app.target).classList.contains("home-action-card--missing")).toBe(true);
		destroy?.();
		const env = { url: "https://erp.example.org", username: "demo" };
		await mountWithApps(p, [env]);
		card("odoo:" + app.target).click();
		await settle();
		expect(openOdooApplication).toHaveBeenCalledWith(expect.anything(), env);
		expect(navigations).toEqual([]);
	});

	it("show a target gone with a sign and its name, and remove it after a confirmation", async () => {
		const p = addOwnShortcut(defaultHomePrefs(), gone);
		await mountHome(p);
		const el = card("note:deleted");
		expect(el.classList.contains("home-action-card--missing")).toBe(true);
		expect(el.querySelector(".home-action-card__icon")!.textContent).toBe("⚠️");
		expect(el.textContent).toContain(t("home_custom.own.missing", { kind: "Note" }));
		expect(el.getAttribute("aria-label")).toBe(t("home_custom.own.missing_aria", { kind: "Note" }));
		vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
		el.click();
		await settle();
		expect(cardIds()).toContain("note:deleted");
		expect(stored.size).toBe(0);
		el.click();
		await settle();
		expect(Dialog.confirm).toHaveBeenCalledTimes(2);
		expect(cardIds()).not.toContain("note:deleted");
		expect(homePrefs().shortcuts.some((s) => s.own)).toBe(false);
		expect(JSON.parse(stored.get(HOME_PREFS_KEY)!).shortcuts.some((s: any) => s.own)).toBe(false);
		expect(navigations).toEqual([]);
	});

	it("named after their kind and still opening when their kind cannot be read", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await mountWithApps(addOwnShortcut(defaultHomePrefs(), tag), [], { getAllTags: async () => { throw new Error("closed"); } });
		const el = card("tag:t1");
		expect(el.classList.contains("home-action-card--missing")).toBe(false);
		expect(el.querySelector(".home-action-card__label")!.textContent).toBe(t("home_custom.own.kind.tag"));
		el.click();
		expect(navigations).toEqual(["/tags/t1"]);
		warn.mockRestore();
	});
});

/** mountHome, with the given applications and tag service. */
async function mountWithApps(prefs: HomePrefs, apps: object[], tags?: object): Promise<any> {
	await saveHomePrefs({ setUserGraphicPref: async () => {} }, prefs);
	const eventBus = new EventBus();
	eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => navigations.push(e.detail.url));
	const env = {
		eventBus,
		noteService: { getNotes: async () => NOTES, getNewId: () => "fresh" },
		appService: { getApps: async () => apps },
		serverService: { getServers: async () => [] },
		tagService: { getRootTags: async () => [], getAllTags: async () => [], ...tags },
		deploymentService: { deployments: [] },
		databaseService: {
			setUserGraphicPref: async (k: string, v: string) => { stored.set(k, v); },
			getAllNotePerServerStatuses: async () => [],
			getAllNoteLinks: async () => [],
		},
		syncService: { chat: { unreadTotal: async () => 0 }, calendar: { cached: async () => [], knownUid: async () => null } },
	};
	const c: any = await mount(HomeComponent as any, host, { env } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
	return c;
}
