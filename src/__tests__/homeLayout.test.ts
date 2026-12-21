// @vitest-environment jsdom
// The home page draws from the home preferences (models/homePrefs.ts): its
// shortcuts in their order, the hidden ones left out, its sections, the
// number of quick-access notes, the layout and the icon size.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../plugins/smsGatewayPlugin", () => ({
	SmsGatewayPlugin: { getCapabilities: async () => ({ dialerRoleHeld: (globalThis as any).__dialer === true }) },
}));

import { EventBus, mount } from "@odoo/owl";
import { HomeComponent } from "../components/home/home_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import {
	defaultHomePrefs,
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

async function mountHome(prefs: HomePrefs): Promise<void> {
	await saveHomePrefs({ setUserGraphicPref: async () => {} }, prefs);
	const eventBus = new EventBus();
	eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => navigations.push(e.detail.url));
	const env = {
		eventBus,
		noteService: { getNotes: async () => NOTES, getNewId: () => "fresh" },
		appService: { getApps: async () => [{}, {}] },
		serverService: { getServers: async () => [{}] },
		tagService: { getRootTags: async () => [{ id: "t1", name: "Travail", color: "#123456" }] },
		deploymentService: { deployments: [] },
		syncService: { chat: { unreadTotal: async () => 3 } },
	};
	const c: any = await mount(HomeComponent as any, host, { env } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
}

const cards = () => [...host.querySelectorAll<HTMLElement>(".home-action-card")];
const cardIds = () => cards().map((c) => c.dataset.shortcut);

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	navigations = [];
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
		expect(cardIds()).toEqual(["notes", "calendar", "map", "servers", "chat", "odoo"]);
		destroy?.();
		(globalThis as any).__dialer = true;
		await mountHome(defaultHomePrefs());
		expect(cardIds()).toEqual(["notes", "calendar", "map", "servers", "chat", "odoo", "phone"]);
	});

	it("follows the stored order and visibility, « Nouvelle » marked by the accent", async () => {
		let p = setShortcutVisible(defaultHomePrefs(), "new", true);
		p = setShortcutVisible(p, "map", false);
		p = moveShortcut(p, 5, 0);
		await mountHome(p);
		expect(cardIds()).toEqual(["chat", "notes", "new", "calendar", "servers", "odoo"]);
		const fresh = host.querySelector<HTMLElement>('[data-shortcut="new"]')!;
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
		expect(navigations).toEqual(["/notes", "/note/fresh", "/activities", "/map", "/applications", "/chat", "/applications"]);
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

	it("with every shortcut hidden, offers the page that shows them again", async () => {
		const p = { ...defaultHomePrefs(), shortcuts: defaultHomePrefs().shortcuts.map((s) => ({ ...s, visible: false })) };
		await mountHome(p);
		expect(host.querySelector("#home-actions")).toBeNull();
		const button = host.querySelector<HTMLButtonElement>("#home-customize")!;
		expect(button.textContent).toBe(t("home_custom.title"));
		button.click();
		expect(navigations).toEqual(["/options/home"]);
	});
});
