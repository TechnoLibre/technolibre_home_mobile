// @vitest-environment jsdom
// The information cards of the home page (home_widgets_component.ts): each
// card switched on shows what the phone holds, its empty state or that it
// could not read, leads to its page by named buttons of its own, and
// « Synchroniser » syncs every server then says how it went.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the cards on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
// @ts-ignore: test helpers of the mock
import { __resetNetwork, __setNetworkStatus } from "../__mocks__/@capacitor/network";
import { HomeWidgetsComponent } from "../components/home/home_widgets_component";
import { forgetDeviceCounts, rememberDeviceCounts } from "../components/options/security/device_check_cache";
import { Events } from "../constants/events";
import { getCurrentLocale, t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import { syncConfigIdFor } from "../models/syncConfig";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const APP = { url: "https://a.example.org", username: "ana", database: "base_a", autoSync: true };
const CFG = syncConfigIdFor(APP.url, APP.username, APP.database);
const tomorrow = () => {
	const d = new Date();
	d.setDate(d.getDate() + 1);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

let host: HTMLElement;
let destroy: (() => void) | null = null;
let navigations: string[];
let eventBus: EventBus;

interface Fakes {
	apps: object[];
	activities: object[];
	statuses: object[];
	channels: object[];
	unread: number;
	syncNow: (configId: string) => Promise<any>;
	failCalendar?: boolean;
	/** How many times the sync card read the note links, and the unread card the conversations. */
	linkReads: number;
	conversationReads: number;
}

let fakes: Fakes;

async function mountCards(widgets: Partial<Record<"event" | "sync" | "unread" | "device", boolean>>): Promise<void> {
	eventBus = new EventBus();
	eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => navigations.push(e.detail.url));
	const env = {
		eventBus,
		appService: { getApps: async () => fakes.apps },
		noteService: { getNotes: async () => [] },
		databaseService: {
			getAllNotePerServerStatuses: async () => fakes.statuses,
			getAllNoteLinks: async () => {
				fakes.linkReads++;
				return [];
			},
		},
		notificationService: { syncNow: (id: string) => fakes.syncNow(id) },
		syncService: {
			calendar: {
				cached: async () => {
					if (fakes.failCalendar) throw new Error("closed");
					return fakes.activities;
				},
				knownUid: async () => 7,
			},
			chat: {
				unreadTotal: async () => fakes.unread,
				conversations: async () => {
					fakes.conversationReads++;
					return fakes.channels;
				},
				repo: {
					partners: async () => [],
					membersBySource: async () => new Map(),
					sourceState: async () => ({ selfPartnerId: null, globalMuteUntil: null }),
				},
			},
		},
	};
	const props = { widgets: { event: false, sync: false, unread: false, device: false, ...widgets } };
	const c: any = await mount(HomeWidgetsComponent as any, host, { env, props } as any);
	destroy = () => c.__owl__.app.destroy();
	await settle();
}

const card = (id: string) => host.querySelector<HTMLElement>(`#home-widget-${id}`)!;
const buttons = (id: string) => [...card(id).querySelectorAll<HTMLButtonElement>("button")];
const button = (id: string, text: string) => buttons(id).find((b) => b.textContent!.includes(text))!;

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	navigations = [];
	fakes = {
		apps: [APP],
		activities: [{ configId: CFG, resId: 1, recordName: "Devis 12", typeName: "Appel", summary: "Rappeler", deadline: tomorrow(), userId: 7, done: false }],
		statuses: [{ id: "n1", perServer: { [CFG]: "conflict" } }, { id: "n2", perServer: { [CFG]: "pending" } }],
		channels: [{ configId: CFG, channelId: 4, channelType: "chat", name: "Équipe", unreadCounter: 2, needactionCounter: 0, lastInterestDt: "2026-06-01", isMember: true, isPinned: true }],
		unread: 2,
		syncNow: vi.fn(async () => ({ errors: [], pushed: 0, pulled: 0 })),
		linkReads: 0,
		conversationReads: 0,
	};
});

afterEach(() => {
	destroy?.();
	destroy = null;
	host.remove();
	__resetNetwork();
	__clearPluginMocks();
	forgetDeviceCounts();
	localStorage.clear();
	vi.restoreAllMocks();
});

describe("home information cards", () => {
	it("show only the cards switched on, each a section named by its heading", async () => {
		await mountCards({ event: true, unread: true });
		expect([...host.querySelectorAll("section.home-widget")].map((s) => s.id)).toEqual(["home-widget-event", "home-widget-unread"]);
		for (const s of host.querySelectorAll("section.home-widget")) {
			const heading = host.querySelector(`#${s.getAttribute("aria-labelledby")}`)!;
			expect(heading.tagName).toBe("H2");
			expect(heading.textContent!.trim()).toBeTruthy();
		}
	});

	it("show the next event, named in full, opening the calendar", async () => {
		await mountCards({ event: true });
		const next = host.querySelector<HTMLButtonElement>("#home-widget-event-next")!;
		expect(next.textContent).toContain("Rappeler");
		expect(next.getAttribute("aria-label")).toMatch(/^Demain, Rappeler, Devis 12 · a\.example\.org$/);
		next.click();
		button("event", t("home_widget.event.open")).click();
		expect(navigations).toEqual(["/activities", "/activities"]);
	});

	it("say when nothing is planned, and count the overdue activities by words and a sign", async () => {
		fakes.activities = [{ configId: CFG, resId: 1, recordName: "R", deadline: "2000-01-01", userId: 7, done: false }];
		await mountCards({ event: true });
		expect(card("event").textContent).toContain(t("home_widget.event.none"));
		expect(card("event").querySelector(".home-widget__alert")!.textContent).toBe("⚠ " + t("home_widget.event.overdue_one"));
	});

	it("say a card could not read, the others still drawn", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		fakes.failCalendar = true;
		await mountCards({ event: true, sync: true });
		expect(card("event").textContent).toContain(t("home_widget.unreadable"));
		expect(card("sync").textContent).toContain("a.example.org");
		expect(warn).toHaveBeenCalled();
	});

	it("give each server's state in words, and lead to its conflicts and the sync history", async () => {
		await mountCards({ sync: true });
		const row = card("sync").querySelector(".home-widget__row")!;
		expect(row.textContent).toContain(t("home_widget.sync.never"));
		const state = row.querySelector(".home-widget__state")!;
		expect(state.textContent).toBe("⚠ " + [t("home_widget.sync.conflict_one"), t("home_widget.sync.pending_one")].join(" · "));
		expect(state.classList.contains("home-widget__state--alert")).toBe(true);
		button("sync", t("home_widget.sync.conflicts")).click();
		button("sync", t("home_widget.sync.history")).click();
		expect(navigations).toEqual(["/notes/updated", "/options/sync_data"]);
	});

	it("without a server, offer to add one and no sync", async () => {
		fakes.apps = [];
		await mountCards({ sync: true });
		expect(card("sync").textContent).toContain(t("home_widget.sync.none"));
		expect(host.querySelector("#home-widget-sync-now")).toBeNull();
		button("sync", t("home_widget.sync.add")).click();
		expect(navigations).toEqual(["/applications/add"]);
	});

	it("sync every server on « Synchroniser », say how it went and read the card again", async () => {
		const app2 = { ...APP, username: "zoe" };
		fakes.apps = [APP, app2];
		await mountCards({ sync: true });
		fakes.statuses = [];
		localStorage.setItem("sync.lastRunAtByServer", JSON.stringify({ [CFG]: new Date().toISOString() }));
		host.querySelector<HTMLButtonElement>("#home-widget-sync-now")!.click();
		await settle();
		expect(fakes.syncNow).toHaveBeenCalledTimes(2);
		expect(fakes.syncNow).toHaveBeenCalledWith(syncConfigIdFor(app2.url, app2.username, app2.database));
		expect(card("sync").querySelector("[role=status]")!.textContent).toBe(t("applications.sync_now_done"));
		const states = [...card("sync").querySelectorAll(".home-widget__state")].map((e) => e.textContent);
		// The server never synced on this phone says so on its line above, without « À jour »
		expect(states).toEqual(["✓ " + t("home_widget.sync.up_to_date")]);
	});

	it("try no sync offline, and count the errors of a sync", async () => {
		__setNetworkStatus({ connected: false, connectionType: "none" });
		await mountCards({ sync: true });
		host.querySelector<HTMLButtonElement>("#home-widget-sync-now")!.click();
		await settle();
		expect(fakes.syncNow).not.toHaveBeenCalled();
		expect(card("sync").querySelector("[role=status]")!.textContent).toBe(t("applications.sync_now_offline"));
		__setNetworkStatus({ connected: true, connectionType: "wifi" });
		fakes.syncNow = vi.fn(async () => ({ errors: ["a", "b"] }));
		host.querySelector<HTMLButtonElement>("#home-widget-sync-now")!.click();
		await settle();
		expect(card("sync").querySelector("[role=status]")!.textContent).toBe(t("applications.sync_now_errors_other", { count: 2 }));
	});

	it("list the unread conversations by name and count, read again at each change of the chat", async () => {
		await mountCards({ unread: true });
		const link = card("unread").querySelector<HTMLButtonElement>(".home-widget__link")!;
		expect(link.getAttribute("aria-label")).toBe(t("home_widget.unread.row_other", { name: "Équipe", count: 2 }));
		link.click();
		button("unread", t("home_widget.unread.open")).click();
		expect(navigations).toEqual([`/chat/${encodeURIComponent(CFG)}/4`, "/chat"]);
		fakes.unread = 0;
		fakes.channels = [];
		eventBus.trigger(Events.CHAT_CHANGED);
		await settle();
		expect(card("unread").textContent).toContain(t("home_widget.unread.none"));
	});

	it("read the sync and unread cards once more after a burst of signals, not once a signal", async () => {
		await mountCards({ sync: true, unread: true });
		const links = fakes.linkReads;
		const conversations = fakes.conversationReads;
		for (let i = 0; i < 50; i++) eventBus.trigger(Events.NOTE_PULLED);
		for (let i = 0; i < 20; i++) eventBus.trigger(Events.CHAT_CHANGED);
		await settle();
		expect(fakes.linkReads - links).toBeGreaterThanOrEqual(1);
		expect(fakes.linkReads - links).toBeLessThanOrEqual(2);
		expect(fakes.conversationReads - conversations).toBeGreaterThanOrEqual(1);
		expect(fakes.conversationReads - conversations).toBeLessThanOrEqual(2);
	});

	it("off a phone, say the device is read there only, still leading to Security", async () => {
		await mountCards({ device: true });
		expect(card("device").textContent).toContain(t("home_widget.device.phone_only"));
		expect(buttons("device")).toHaveLength(1);
		button("device", t("home_widget.device.security")).click();
		expect(navigations).toEqual(["/options/security"]);
	});

	it("on a phone, give the battery, the free storage and the security check's count", async () => {
		vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
		__setPluginMock("DeviceStatsPlugin", {
			getBattery: async () => ({ levelPct: 12, charging: false }),
			getStorage: async () => ({ freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3 }),
		});
		rememberDeviceCounts({ ok: 7, fix: 2, unknown: 1 });
		await mountCards({ device: true });
		const fact = (id: string) => card("device").querySelector<HTMLElement>(`[data-fact="${id}"]`)!;
		expect(fact("battery").textContent).toBe("⚠ " + t("home_widget.device.battery", { pct: 12 }));
		expect(fact("battery").classList.contains("home-widget__alert")).toBe(true);
		expect(fact("storage").textContent).toBe("💾 " + t("home_widget.device.storage", {
			free: formatBytes(2 * 1024 ** 3, getCurrentLocale()), total: formatBytes(64 * 1024 ** 3, getCurrentLocale()),
		}));
		expect(fact("security").textContent).toBe("⚠ " + t("home_widget.device.security_fix_other", { count: 2 }));
		button("device", t("home_widget.device.resources")).click();
		expect(navigations).toEqual(["/options/resources"]);
	});
});
